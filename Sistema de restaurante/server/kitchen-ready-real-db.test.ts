import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { categories, orderItems, orderStatusHistory, orders, products, restaurantSettings, restaurantTables, tableSessions } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { createTable, getDb, getOperationalOrders } from "./db";
import { UNDO_READY_MS } from "./db/kitchenReady";
import { adminKitchenRouter } from "./routers/admin/kitchen";
import { adminOrdersRouter } from "./routers/admin/orders";
import { adminTablesRouter } from "./routers/admin/tables";

const ctx = (role: "staff" | "user") => ({ user: { id: 1, role, openId: `kitchen-ready-${role}` }, req: { headers: {}, cookies: {} }, res: {} }) as unknown as TrpcContext;

describe.skipIf(!process.env.DATABASE_URL)("cozinha marca pronto (banco real)", () => {
  const ids: number[] = [];
  const kitchen = adminKitchenRouter.createCaller(ctx("staff"));
  const team = adminOrdersRouter.createCaller(ctx("staff"));
  const db = async () => { const value = await getDb(); if (!value) throw new Error("sem banco"); return value; };
  let sequence = 0;

  async function insertOrder(values: Partial<typeof orders.$inferInsert> = {}) {
    const now = Date.now();
    const result = await (await db()).insert(orders).values({ publicCode: `KR${String(now).slice(-7)}-${sequence++}`, customerId: 999999, customerName: "Cliente de teste (pronto)", customerPhone: "85999990000", status: "PREPARING", fulfillmentType: "DINE_IN", paymentMethod: "CASH", subtotalCents: 1000, totalCents: 1000, createdAt: now, updatedAt: now, ...values } as typeof orders.$inferInsert);
    const id = Number(result[0].insertId);
    ids.push(id);
    return id;
  }
  const read = async (id: number) => (await (await db()).select().from(orders).where(eq(orders.id, id)))[0];
  const history = async (id: number) => (await (await db()).select().from(orderStatusHistory).where(eq(orderStatusHistory.orderId, id)).orderBy(orderStatusHistory.id)).map(entry => entry.status);

  // order_status_history é append-only (gatilho no banco): só os pedidos saem.
  afterAll(async () => { if (ids.length) await (await db()).delete(orders).where(inArray(orders.id, ids)); });

  it("aceitar já põe em produção, com os dois passos no histórico e na ordem", async () => {
    const id = await insertOrder({ status: "PENDING" });
    await team.updateOrderStatus({ orderId: id, status: "ACCEPTED", expectedStatus: "PENDING" });
    const row = await read(id);
    expect(row).toMatchObject({ status: "PREPARING", readyAt: null });
    expect(row.preparingAt).toBe(row.acceptedAt);
    expect(await history(id)).toEqual(["ACCEPTED", "PREPARING"]);
  });

  it("mesa e retirada ficam prontas para retirar, e a hora chega ao painel", async () => {
    for (const fulfillmentType of ["DINE_IN", "PICKUP"] as const) {
      const id = await insertOrder({ fulfillmentType });
      await kitchen.markOrderReady({ orderId: id });
      expect(await read(id)).toMatchObject({ status: "READY_FOR_PICKUP", readyAt: expect.any(Number) });
      expect((await getOperationalOrders()).find(order => order.id === id)?.readyAt).toEqual(expect.any(Number));
    }
  });

  it("entrega pronta continua em produção para o cliente até o entregador sair", async () => {
    const id = await insertOrder({ fulfillmentType: "DELIVERY" });
    await kitchen.markOrderReady({ orderId: id });
    expect(await read(id)).toMatchObject({ status: "PREPARING", readyAt: expect.any(Number) });
    expect(await history(id)).toEqual([]);
    await team.updateOrderStatus({ orderId: id, status: "OUT_FOR_DELIVERY", expectedStatus: "PREPARING" });
    await expect(kitchen.undoOrderReady({ orderId: id })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("mesa de verdade: rodada aceita, pronta e servida, com a comanda ainda aberta e a pagar", async () => {
    const conn = await db();
    const now = Date.now();
    const [{ insertId: categoryId }] = await conn.insert(categories).values({ name: `Cozinha teste ${now}`, slug: `cozinha-teste-${now}`, createdAt: now, updatedAt: now } as typeof categories.$inferInsert);
    const [{ insertId: productId }] = await conn.insert(products).values({ categoryId, name: "Prato de teste", slug: `prato-teste-${now}`, priceCents: 2500, createdAt: now, updatedAt: now } as typeof products.$inferInsert);
    // Configuração da loja é linha única: só cria se faltar (banco vazio da CI).
    const [existingSettings] = await conn.select({ id: restaurantSettings.id }).from(restaurantSettings).limit(1);
    const [created] = existingSettings ? [] : await conn.insert(restaurantSettings).values({ storeName: "Loja de teste (CI)", isAcceptingOrders: true, minimumOrderCents: 0, createdAt: now, updatedAt: now }).$returningId();
    const tableId = await createTable({ label: `Mesa cozinha ${now}`, sector: "Teste", capacity: 4 });
    const tables = adminTablesRouter.createCaller(ctx("staff"));
    try {
      const { sessionId } = await tables.seatTable({ tableId, partySize: 2 });
      await tables.addManualRound({ tableId, items: [{ productId, quantity: 2, addonOptionIds: [] }], operationId: `kr-mesa-${now}` } as never);
      const queued = (await getOperationalOrders()).find(order => order.tableLabel === `Mesa cozinha ${now}`);
      expect(queued).toMatchObject({ fulfillmentType: "DINE_IN", status: "PENDING" });
      const orderId = queued!.id;
      ids.push(orderId);
      await team.updateOrderStatus({ orderId, status: "ACCEPTED", expectedStatus: "PENDING" });
      await kitchen.markOrderReady({ orderId });
      await team.updateOrderStatus({ orderId, status: "COMPLETED", expectedStatus: "READY_FOR_PICKUP" });
      expect(await read(orderId)).toMatchObject({ status: "COMPLETED", paymentStatus: "PENDING" });
      const [session] = await conn.select().from(tableSessions).where(eq(tableSessions.id, sessionId));
      expect(session.status).toBe("OPEN");
      expect((await tables.sessionDetail({ sessionId }) as { balanceDueCents: number }).balanceDueCents).toBeGreaterThan(0);
    } finally {
      if (ids.length) await conn.delete(orderItems).where(inArray(orderItems.orderId, ids));
      await conn.delete(tableSessions).where(eq(tableSessions.tableId, tableId));
      await conn.delete(restaurantTables).where(eq(restaurantTables.id, tableId));
      await conn.delete(products).where(eq(products.id, productId));
      await conn.delete(categories).where(eq(categories.id, categoryId));
      if (created) await conn.delete(restaurantSettings).where(eq(restaurantSettings.id, created.id));
    }
  });

  it("cinco toques ao mesmo tempo marcam uma vez só", async () => {
    const id = await insertOrder();
    const results = await Promise.all(Array.from({ length: 5 }, () => kitchen.markOrderReady({ orderId: id })));
    expect(results.filter(result => !result.alreadyReady)).toHaveLength(1);
    expect(await history(id)).toEqual(["READY_FOR_PICKUP"]);
  });

  it("desfazer devolve à fila, uma vez, dentro do prazo", async () => {
    const id = await insertOrder();
    await kitchen.markOrderReady({ orderId: id });
    await kitchen.undoOrderReady({ orderId: id });
    await kitchen.undoOrderReady({ orderId: id });
    expect(await read(id)).toMatchObject({ status: "PREPARING", readyAt: null });
    expect(await history(id)).toEqual(["READY_FOR_PICKUP", "PREPARING"]);
    const late = await insertOrder({ status: "READY_FOR_PICKUP", readyAt: Date.now() - UNDO_READY_MS - 1000 });
    await expect(kitchen.undoOrderReady({ orderId: late })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("recusa pedido não aceito, cancelado ou inexistente, e quem não é da equipe", async () => {
    await expect(kitchen.markOrderReady({ orderId: await insertOrder({ status: "PENDING" }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(kitchen.markOrderReady({ orderId: await insertOrder({ status: "CANCELLED" }) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(kitchen.markOrderReady({ orderId: 2_000_000_000 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const id = await insertOrder();
    await expect(adminKitchenRouter.createCaller(ctx("user")).markOrderReady({ orderId: id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await read(id)).status).toBe("PREPARING");
  });
});
