import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { orderItems, orders, payments } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

const gateway = vi.hoisted(() => ({ createPixPayment: vi.fn() }));
vi.mock("./payments/paymentService", async importOriginal => ({
  ...(await importOriginal<typeof import("./payments/paymentService")>()),
  getActiveGatewayAndProvider: vi.fn(async () => ({
    gateway: { apiKey: "token", label: "Mercado Pago" },
    provider: { getCapabilities: () => ({ pix: true, card: true, installments: false }), createPixPayment: gateway.createPixPayment },
  })),
}));

import { getDb } from "./db/client";
import { insertPricedOrder, orderRouter } from "./routers/order";

/** Pix vencido → o acompanhamento oferece outro, e a cobrança nova volta o pagamento a PENDING (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("gerar novo Pix depois do vencimento", () => {
  const ids: number[] = [];
  const phone = `85${String(Date.now()).slice(-9)}`;
  const caller = orderRouter.createCaller({ user: null, req: { ip: "203.0.113.120", protocol: "https", headers: {} }, res: {} } as unknown as TrpcContext);

  afterAll(async () => {
    const db = (await getDb())!;
    for (const id of ids) {
      await db.delete(payments).where(eq(payments.orderId, id));
      await db.delete(orderItems).where(eq(orderItems.orderId, id));
      await db.delete(orders).where(eq(orders.id, id));
    }
  });

  it("aviso de vencimento aparece como 'gerar novo' e a nova cobrança volta a PENDING", async () => {
    const db = (await getDb())!;
    const priced = { items: [{ product: { id: 999999, name: "Teste" }, quantity: 1, note: undefined, addons: [], unitPriceCents: 1000, lineTotalCents: 1000 }], subtotalCents: 1000, deliveryFeeCents: 0, discountCents: 0, totalCents: 1000 } as never;
    const { orderId, code } = await db.transaction(tx => insertPricedOrder({ db: tx, priced, fulfillmentType: "PICKUP", origin: "SITE", paymentMethod: "PIX", customerId: 999999, customerName: "Teste Pix", customerPhone: phone, now: Date.now() }));
    ids.push(orderId);
    const now = Date.now();
    await db.insert(payments).values({ orderId, method: "PIX", status: "EXPIRED", amountCents: 1000, providerReference: "pix-velho", metadata: JSON.stringify({ pixCopyPaste: "velho", pixExpiresAt: now + 60_000 }), createdAt: now, updatedAt: now });

    const [semCodigo] = await caller.track({ phone });
    expect(semCodigo).toMatchObject({ full: false });
    expect(JSON.stringify(semCodigo)).not.toContain(code);
    const [before] = await caller.track({ phone, codes: [code] });
    expect(before).toMatchObject({ regeneratePixCode: code, pixCharge: null });

    gateway.createPixPayment.mockResolvedValue({ providerPaymentId: "pix-novo", status: "PENDING", pixCopyPaste: "novo", expiresAt: Date.now() + 30 * 60_000 });
    await expect(caller.createPixPayment({ publicCode: code, customerPhone: phone, payerCpf: "12345678909" })).resolves.toMatchObject({ pixCopyPaste: "novo" });

    const [row] = await db.select().from(payments).where(eq(payments.orderId, orderId));
    expect(row).toMatchObject({ status: "PENDING", providerReference: "pix-novo" });
    const [after] = await caller.track({ phone, codes: [code] });
    expect(after).toMatchObject({ regeneratePixCode: null, pixCharge: { pixCopyPaste: "novo" } });
  });
});
