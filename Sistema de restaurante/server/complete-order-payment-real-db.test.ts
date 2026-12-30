import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { orderItems, orders, payments } from "../drizzle/schema";
import { getDb } from "./db/client";
import { insertPricedOrder } from "./routers/order";
import { adminOrdersRouter } from "./routers/admin/orders";
import type { TrpcContext } from "./_core/context";

/** Concluir o pedido só dá baixa no que é recebido em mãos (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("concluir pedido — baixa do pagamento", () => {
  const ids: number[] = [];
  const admin = adminOrdersRouter.createCaller({ user: { id: 1, openId: "admin", name: "Admin", email: "a@test.local", loginMethod: "local", role: "admin", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() }, req: {}, res: {} } as unknown as TrpcContext);

  afterAll(async () => {
    const db = (await getDb())!;
    for (const id of ids) {
      await db.delete(payments).where(eq(payments.orderId, id));
      await db.delete(orderItems).where(eq(orderItems.orderId, id));
      await db.delete(orders).where(eq(orders.id, id));
    }
  });

  async function complete(method: "CASH" | "CARD_ONLINE", status: "PENDING" | "REFUNDED") {
    const db = (await getDb())!;
    const priced = { items: [{ product: { id: 999999, name: "Teste" }, quantity: 1, note: undefined, addons: [], unitPriceCents: 1000, lineTotalCents: 1000 }], subtotalCents: 1000, deliveryFeeCents: 0, discountCents: 0, totalCents: 1000 } as never;
    const { orderId } = await db.transaction(tx => insertPricedOrder({ db: tx, priced, fulfillmentType: "PICKUP", origin: "BALCAO", paymentMethod: method, customerId: 999999, customerName: "Teste baixa", customerPhone: "85999990000", now: Date.now() }));
    ids.push(orderId);
    const now = Date.now();
    await db.insert(payments).values({ orderId, method, status, amountCents: 1000, createdAt: now, updatedAt: now });
    await db.update(orders).set({ status: "READY_FOR_PICKUP" }).where(eq(orders.id, orderId));
    await admin.updateOrderStatus({ orderId, status: "COMPLETED" });
    const [payment] = await db.select().from(payments).where(eq(payments.orderId, orderId));
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    return { order: order!.status, orderPayment: order!.paymentStatus, payment: payment!.status };
  }

  it("dinheiro pendente vira pago", async () => {
    await expect(complete("CASH", "PENDING")).resolves.toEqual({ order: "COMPLETED", orderPayment: "PAID", payment: "PAID" });
  });
  it("cartão online nunca pago conclui sem marcar como pago", async () => {
    await expect(complete("CARD_ONLINE", "PENDING")).resolves.toEqual({ order: "COMPLETED", orderPayment: "PENDING", payment: "PENDING" });
  });
  it("estornado continua estornado", async () => {
    await expect(complete("CASH", "REFUNDED")).resolves.toEqual({ order: "COMPLETED", orderPayment: "PENDING", payment: "REFUNDED" });
  });
});
