import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { orderChangeLogs, orders, payments } from "../drizzle/schema";
import { getDb } from "./db/client";
import { markOrderPaymentFailedByPublicCode, markOrderPaymentPaidByPublicCode } from "./db/orders";
import { getOperationalOrders } from "./db/operationalOrders";
import { adminOrdersRouter } from "./routers/admin/orders";
import type { TrpcContext } from "./_core/context";

const { sendOwnerAlert } = vi.hoisted(() => ({ sendOwnerAlert: vi.fn() }));
vi.mock("./_core/alerts", async importOriginal => ({ ...(await importOriginal<typeof import("./_core/alerts")>()), sendOwnerAlert }));

/** Pagamento pendente ou vencido recebido por fora ganha baixa manual (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("registrar pagamento recebido", () => {
  const ids: number[] = [];
  const as = (role: "admin" | "staff") => adminOrdersRouter.createCaller({ user: { id: 41, openId: role, name: role, email: null, loginMethod: "local", role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() }, req: {}, res: {} } as unknown as TrpcContext);

  afterAll(async () => {
    const db = (await getDb())!;
    // order_change_logs é append-only no banco: o histórico fica.
    for (const id of ids) {
      await db.delete(payments).where(eq(payments.orderId, id));
      await db.delete(orders).where(eq(orders.id, id));
    }
  });

  async function order(payment: { method: "PIX" | "CASH" | "CARD_ONLINE"; status: "PENDING" | "EXPIRED" | "PAID" | "REFUNDED" | "CANCELLED"; providerReference?: string }, status: "PENDING" | "COMPLETED" | "CANCELLED" = "COMPLETED") {
    const db = (await getDb())!;
    const now = Date.now();
    const [result] = await db.insert(orders).values({ publicCode: `RP-${now % 1e8}-${ids.length}`, customerId: 999999, customerName: "Teste baixa manual", customerPhone: "85999990000", fulfillmentType: "PICKUP", origin: "BALCAO", status, paymentMethod: payment.method, subtotalCents: 1000, deliveryFeeCents: 0, totalCents: 1000, createdAt: now, updatedAt: now });
    const orderId = Number(result.insertId);
    ids.push(orderId);
    await db.insert(payments).values({ orderId, amountCents: 1000, createdAt: now, updatedAt: now, ...payment });
    return orderId;
  }
  const read = async (orderId: number) => {
    const db = (await getDb())!;
    const [payment] = await db.select().from(payments).where(eq(payments.orderId, orderId));
    const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
    const logs = await db.select().from(orderChangeLogs).where(eq(orderChangeLogs.orderId, orderId));
    return { payment: payment!.status, order: row!.paymentStatus, logs: logs.map(log => [log.changeType, log.changedByUserId]) };
  };

  it("equipe baixa Pix pela chave pendente em pedido concluído, com auditoria, uma vez só", async () => {
    const orderId = await order({ method: "PIX", status: "PENDING" });
    await as("staff").registerPaymentReceived({ orderId });
    await expect(as("staff").registerPaymentReceived({ orderId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await read(orderId)).toEqual({ payment: "PAID", order: "PAID", logs: [["PAYMENT_RECEIVED", 41]] });
  });

  it("cobrança online vencida: a equipe é recusada e o administrador registra", async () => {
    const orderId = await order({ method: "PIX", status: "EXPIRED", providerReference: `mp-${Date.now()}` });
    await expect(as("staff").registerPaymentReceived({ orderId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await read(orderId)).toMatchObject({ payment: "EXPIRED", order: "PENDING", logs: [] });
    await as("admin").registerPaymentReceived({ orderId });
    expect(await read(orderId)).toMatchObject({ payment: "PAID", order: "PAID" });
  });

  it("cliente paga a cobrança online depois do recebido por fora: alerta, e estornar o dobro não mexe no pedido", async () => {
    const reference = `mp-dobro-${Date.now()}`;
    const orderId = await order({ method: "PIX", status: "PENDING", providerReference: reference });
    const [row] = await (await getDb())!.select({ publicCode: orders.publicCode }).from(orders).where(eq(orders.id, orderId));
    await as("admin").registerPaymentReceived({ orderId });
    await markOrderPaymentPaidByPublicCode(row!.publicCode, reference);
    expect(sendOwnerAlert).toHaveBeenCalledTimes(1);
    await markOrderPaymentFailedByPublicCode(row!.publicCode, reference, "REFUNDED");
    expect(await read(orderId)).toMatchObject({ payment: "PAID", order: "PAID" });
  });

  it.each(["REFUNDED", "CANCELLED", "PAID"] as const)("pagamento %s não muda", async status => {
    const orderId = await order({ method: "CASH", status });
    await expect(as("admin").registerPaymentReceived({ orderId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await read(orderId)).toMatchObject({ payment: status, logs: [] });
  });

  it("pedido cancelado não recebe pagamento", async () => {
    const orderId = await order({ method: "CASH", status: "PENDING" }, "CANCELLED");
    await expect(as("admin").registerPaymentReceived({ orderId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("o painel recebe só forma e situação do pagamento", async () => {
    const orderId = await order({ method: "PIX", status: "PENDING", providerReference: `mp-painel-${Date.now()}` }, "PENDING");
    const found = (await getOperationalOrders()).find(row => row.id === orderId);
    expect(found).toMatchObject({ paymentState: "PENDING", paymentMethod: "PIX", paymentByGateway: true });
    expect(Object.keys(found!)).not.toContain("providerReference");
  });
});
