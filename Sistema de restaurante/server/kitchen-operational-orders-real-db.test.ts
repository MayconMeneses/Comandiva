import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { orderItemAddons, orderItems, orders, orderStatusHistory, restaurantTables, tableSessions } from "../drizzle/schema";
import { cancelTableSession, createTable, getOperationalOrders, getOrOpenSessionForTable, getRecentCancellations } from "./db";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db/client";
import { adminOrdersRouter } from "./routers/admin/orders";

/**
 * Defeitos da cozinha reproduzidos na análise de 2026-12-22, contra MySQL real:
 * 1. a fila era cortada nos 80 pedidos mais novos de QUALQUER status;
 * 2. cancelar a comanda deixava o prato na fila, e ele virava faturamento.
 * Pula sozinho se DATABASE_URL não estiver configurada.
 */
describe.skipIf(!process.env.DATABASE_URL)("pedidos operacionais da cozinha", () => {
  const orderIds: number[] = [];
  const tableIds: number[] = [];
  let sequence = 0;

  async function requireDb() {
    const db = await getDb();
    if (!db) throw new Error("getDb() retornou null inesperadamente.");
    return db;
  }

  async function insertOrder(values: Partial<typeof orders.$inferInsert>) {
    const db = await requireDb();
    const now = Date.now();
    const result = await db.insert(orders).values({ publicCode: `KT${String(now).slice(-7)}-${sequence++}`, customerId: 999999, customerName: "Cliente de teste (cozinha)", customerPhone: "85999990000", fulfillmentType: "PICKUP", subtotalCents: 1000, totalCents: 1000, createdAt: now, updatedAt: now, ...values });
    const id = Number(result[0].insertId);
    orderIds.push(id);
    return id;
  }

  afterAll(async () => {
    const db = await getDb();
    if (!db) return;
    if (orderIds.length) {
      const items = await db.select({ id: orderItems.id }).from(orderItems).where(inArray(orderItems.orderId, orderIds));
      if (items.length) await db.delete(orderItemAddons).where(inArray(orderItemAddons.orderItemId, items.map(item => item.id)));
      await db.delete(orderItems).where(inArray(orderItems.orderId, orderIds));
      await db.delete(orders).where(inArray(orders.id, orderIds));
    }
    for (const tableId of tableIds) {
      await db.delete(tableSessions).where(eq(tableSessions.tableId, tableId));
      await db.delete(restaurantTables).where(eq(restaurantTables.id, tableId));
    }
  });

  it("o pedido em aberto mais antigo continua na lista com 90 pedidos concluídos mais novos, e traz os complementos", async () => {
    const db = await requireDb();
    const now = Date.now();
    const oldId = await insertOrder({ status: "ACCEPTED", createdAt: now - 50 * 60_000, acceptedAt: now - 48 * 60_000 });
    const item = await db.insert(orderItems).values({ orderId: oldId, productName: "Bacon da Casa", quantity: 2, unitPriceCents: 500, lineTotalCents: 1000, createdAt: now });
    await db.insert(orderItemAddons).values({ orderItemId: Number(item[0].insertId), addonGroupName: "Ponto da carne", addonOptionName: "Bem passada", unitPriceCents: 0, quantity: 1, createdAt: now });
    const completedIds = await Promise.all(Array.from({ length: 90 }, () => insertOrder({ status: "COMPLETED" })));

    const list = await getOperationalOrders();
    const found = list.find(order => order.id === oldId);
    expect(found?.items).toMatchObject([{ productName: "Bacon da Casa", quantity: 2, addons: [{ addonOptionName: "Bem passada" }] }]);
    expect(list.some(order => completedIds.includes(order.id))).toBe(false);
    for (const field of ["payment", "history", "changeLogs", "deliveryStreet"]) expect(found).not.toHaveProperty(field);
  });

  it("pedido em aberto há mais de 24 h continua na lista", async () => {
    const id = await insertOrder({ status: "PENDING", createdAt: Date.now() - 48 * 3600_000 });
    expect((await getOperationalOrders()).some(order => order.id === id)).toBe(true);
  });

  it("cancelar a comanda cancela só as rodadas em aberto, registra no histórico e avisa a cozinha", async () => {
    const tableId = await createTable({ label: "Mesa de teste (cozinha)", sector: "Teste", capacity: 4 });
    tableIds.push(tableId);
    const session = await getOrOpenSessionForTable(tableId);
    const round = { fulfillmentType: "DINE_IN" as const, tableSessionId: session.id, acceptedAt: Date.now() };
    const preparingId = await insertOrder({ ...round, status: "PREPARING" });
    const pendingId = await insertOrder({ ...round, status: "PENDING", acceptedAt: null });
    const servedId = await insertOrder({ ...round, status: "COMPLETED" });

    await cancelTableSession(session.id, 7);

    const db = await requireDb();
    const rows = await db.select({ id: orders.id, status: orders.status }).from(orders).where(inArray(orders.id, [preparingId, pendingId, servedId]));
    expect(Object.fromEntries(rows.map(row => [row.id, row.status]))).toEqual({ [preparingId]: "CANCELLED", [pendingId]: "CANCELLED", [servedId]: "COMPLETED" });
    const history = await db.select().from(orderStatusHistory).where(eq(orderStatusHistory.orderId, preparingId));
    expect(history).toMatchObject([{ status: "CANCELLED", note: "Comanda cancelada", changedByUserId: 7 }]);

    expect((await getOperationalOrders()).some(order => order.id === preparingId)).toBe(false);
    const notices = await getRecentCancellations();
    expect(notices.find(order => order.id === preparingId)?.tableLabel).toBe("Mesa de teste (cozinha)");
    // Nunca foi aceito: a cozinha não chegou a ver, então não há o que avisar.
    expect(notices.some(order => order.id === pendingId)).toBe(false);
  });

  it("atendente cancela o pedido: sai da fila na hora, o aviso fica 2 minutos e some sozinho", async () => {
    const orderId = await insertOrder({ status: "PREPARING", acceptedAt: Date.now() });
    const attendant = { user: { id: 1, role: "staff", name: "Atendente" }, supportSession: null, req: {}, res: {} } as unknown as TrpcContext;
    await adminOrdersRouter.createCaller(attendant).updateOrderStatus({ orderId, status: "CANCELLED" });

    const db = await requireDb();
    const [{ cancelledAt }] = await db.select({ cancelledAt: orders.cancelledAt }).from(orders).where(eq(orders.id, orderId));
    const noticeAt = async (now: number) => (await getRecentCancellations(now)).some(order => order.id === orderId);
    expect((await getOperationalOrders()).some(order => order.id === orderId)).toBe(false);
    expect(await noticeAt(cancelledAt! + 119_000)).toBe(true);
    expect(await noticeAt(cancelledAt! + 121_000)).toBe(false);
  });
});
