import { describe, expect, it, vi } from "vitest";
import { categories, products } from "../drizzle/schema";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getDb: mocks.getDb,
  getStoreSettings: vi.fn(async () => ({ isAcceptingOrders: true })),
}));

import { priceOrder } from "./routers/order";

describe("priceOrder — categoria desativada", () => {
  it("recusa item cuja categoria foi desativada", async () => {
    mocks.getDb.mockResolvedValue({
      select: () => ({ from: (table: unknown) => ({ where: async () => {
        if (table === products) return [{ id: 1, name: "Produto Teste", priceCents: 1000, available: true, categoryId: 1 }];
        if (table === categories) return [{ id: 1, active: false, timeAvailability: "ALWAYS" }];
        return [];
      } }) }),
    });
    await expect(priceOrder({ items: [{ productId: 1, quantity: 1, addonOptionIds: [] }], fulfillmentType: "PICKUP" })).rejects.toMatchObject({ code: "BAD_REQUEST", message: "Produto Teste está indisponível no momento." });
  });
});
