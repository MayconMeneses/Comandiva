import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { restaurantTables, tableServiceRequests, tableSessions } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

vi.mock("./_core/license", async importOriginal => ({
  ...(await importOriginal<typeof import("./_core/license")>()),
  getLicenseSnapshot: vi.fn(async () => ({ features: ["tables_qr", "extra_rounds", "request_bill", "call_waiter"], lockedFeatures: {} })),
}));

import { createTable } from "./db";
import { getDb } from "./db/client";
import { tableRouter } from "./routers/table";

/** A página pública da mesa só lê: abrir o link não pode ocupar a mesa (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("table.resolve não abre comanda", () => {
  const tableIds: number[] = [];
  const caller = tableRouter.createCaller({ user: null, req: { ip: "203.0.113.121", protocol: "https", headers: {} }, res: {} } as unknown as TrpcContext);

  afterAll(async () => {
    const db = (await getDb())!;
    for (const tableId of tableIds) {
      const sessions = await db.select().from(tableSessions).where(eq(tableSessions.tableId, tableId));
      for (const session of sessions) await db.delete(tableServiceRequests).where(eq(tableServiceRequests.tableSessionId, session.id));
      await db.delete(tableSessions).where(eq(tableSessions.tableId, tableId));
      await db.delete(restaurantTables).where(eq(restaurantTables.id, tableId));
    }
  });

  it("só lê; pedir a conta sem pedido é recusado; chamar o garçom abre a comanda", async () => {
    const db = (await getDb())!;
    const tableId = await createTable({ label: `Mesa leitura ${Date.now()}`, sector: "Teste", capacity: 4 });
    tableIds.push(tableId);
    const [table] = await db.select().from(restaurantTables).where(eq(restaurantTables.id, tableId));
    const token = table!.qrToken;
    const sessions = () => db.select().from(tableSessions).where(eq(tableSessions.tableId, tableId));

    await expect(caller.resolve({ token })).resolves.toMatchObject({ session: null, orders: [], totalCents: 0, waiterRequested: false });
    await expect(caller.requestBill({ token })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await sessions()).toHaveLength(0);
    expect((await db.select().from(restaurantTables).where(eq(restaurantTables.id, tableId)))[0]!.status).toBe("FREE");

    await caller.callWaiter({ token });
    expect(await sessions()).toHaveLength(1);
    await expect(caller.resolve({ token })).resolves.toMatchObject({ session: { status: "OPEN" }, waiterRequested: true });
  });
});
