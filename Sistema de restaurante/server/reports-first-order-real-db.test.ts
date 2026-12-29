import { inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { orders } from "../drizzle/schema";
import { getDb } from "./db/client";
import { getReportsAdvanced } from "./db/reports";

/** Primeiro pedido por cliente (MIN ... GROUP BY) no MySQL real. */
describe.skipIf(!process.env.DATABASE_URL)("relatório avançado: cliente novo x recorrente", () => {
  const ids: number[] = [];
  // Datas de 2001: nenhum outro teste cria pedido nessa janela.
  const start = Date.UTC(2001, 4, 10);
  const DAY = 24 * 60 * 60 * 1000;
  const base = 1_500_000_000 + (Date.now() % 100_000_000);

  afterAll(async () => {
    if (ids.length) await (await getDb())!.delete(orders).where(inArray(orders.id, ids));
  });

  it("usa a data do primeiro pedido em toda a história", async () => {
    const db = (await getDb())!;
    const insert = async (customerId: number, createdAt: number, totalCents: number) => {
      const [result] = await db.insert(orders).values({ publicCode: `RP${String(base).slice(-7)}-${ids.length}`, customerId, customerName: "Cliente de teste (relatório)", customerPhone: "85999990000", fulfillmentType: "PICKUP", status: "COMPLETED", subtotalCents: totalCents, totalCents, createdAt, updatedAt: createdAt });
      ids.push(result.insertId);
    };
    await insert(base, start - 100 * DAY, 100);
    await insert(base, start + 1000, 3000);
    await insert(base + 1, start + 2000, 5000);
    await insert(base + 1, start + 3000, 700);

    const result = await getReportsAdvanced(start, start + DAY);
    expect(result.newVsReturning).toEqual({ newCustomers: 1, returningCustomers: 1, newRevenueCents: 5700, returningRevenueCents: 3000 });
  });
});
