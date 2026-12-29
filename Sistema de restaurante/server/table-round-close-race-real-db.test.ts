import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { orderItems, orders, restaurantTables, tableSessions } from "../drizzle/schema";

const hook = vi.hoisted(() => ({ run: async () => {} }));
vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, getOrCreateWalkInCustomer: vi.fn(async () => { await hook.run(); return { id: 999999, name: "Mesa", phone: "0000000000" }; }) };
});
vi.mock("./routers/order", async importOriginal => ({
  ...(await importOriginal<typeof import("./routers/order")>()),
  priceOrder: vi.fn(async () => ({ items: [{ product: { id: 999999, name: "Teste" }, quantity: 1, note: undefined, addons: [], unitPriceCents: 1000, lineTotalCents: 1000 }], subtotalCents: 1000, deliveryFeeCents: 0, discountCents: 0, totalCents: 1000 })),
}));

import { closeTableSession, createTable, getOrOpenSessionForTable } from "./db";
import { getDb } from "./db/client";
import { addRoundToTable } from "./routers/table";

/** Rodada lançada enquanto a comanda é fechada não pode ficar numa comanda encerrada (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("rodada durante o fechamento da comanda", () => {
  const tableIds: number[] = [];

  afterAll(async () => {
    const db = (await getDb())!;
    for (const tableId of tableIds) {
      for (const session of await db.select().from(tableSessions).where(eq(tableSessions.tableId, tableId))) {
        for (const order of await db.select().from(orders).where(eq(orders.tableSessionId, session.id))) {
          await db.delete(orderItems).where(eq(orderItems.orderId, order.id));
          await db.delete(orders).where(eq(orders.id, order.id));
        }
      }
      await db.delete(tableSessions).where(eq(tableSessions.tableId, tableId));
      await db.delete(restaurantTables).where(eq(restaurantTables.id, tableId));
    }
  });

  it("a rodada vai para uma comanda aberta, e o reenvio não abre outra", async () => {
    const db = (await getDb())!;
    const tableId = await createTable({ label: `Mesa corrida ${Date.now()}`, sector: "Teste", capacity: 4 });
    tableIds.push(tableId);
    const first = await getOrOpenSessionForTable(tableId);
    hook.run = async () => { await closeTableSession(first.id, null); };
    const round = () => addRoundToTable({ tableId, items: [], historyNote: "teste", origin: "GARCOM", clientOperationId: `corrida-${tableId}` });

    const result = await round();
    const [session] = await db.select().from(tableSessions).where(eq(tableSessions.id, result.sessionId));
    expect(session!.status).toBe("OPEN");

    hook.run = async () => {};
    await closeTableSession(result.sessionId, null).catch(() => {}); // saldo em aberto: continua aberta
    await db.update(tableSessions).set({ status: "CLOSED" }).where(eq(tableSessions.id, result.sessionId));
    await expect(round()).resolves.toMatchObject({ orderId: result.orderId, sessionId: result.sessionId });
    expect(await db.select().from(tableSessions).where(eq(tableSessions.tableId, tableId))).toHaveLength(2);
  });
});
