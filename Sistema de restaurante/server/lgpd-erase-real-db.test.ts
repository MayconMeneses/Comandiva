import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { customers, orderChangeLogs, orders, phoneVerificationCodes, printJobs, tableReservations } from "../drizzle/schema";

const mocks = vi.hoisted(() => ({ storageDeletePrefix: vi.fn() }));
vi.mock("./storage", async importOriginal => ({ ...(await importOriginal<typeof import("./storage")>()), storageDeletePrefix: mocks.storageDeletePrefix }));

import { getDb } from "./db/client";
import { anonymizeCustomer, erasePhoneData } from "./db/customers";

/** Exclusão LGPD alcança reserva, fila de impressão, anexo e código SMS (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("exclusão LGPD completa", () => {
  const stamp = String(Date.now()).slice(-9);
  const phone = `83${stamp}`;
  const loosePhone = `84${stamp}`;
  let customerId = 0;
  let orderId = 0;

  async function reservation(customerPhone: string) {
    const now = Date.now();
    const [result] = await (await getDb())!.insert(tableReservations).values({ customerName: "Joana", customerPhone, partySize: 2, reservedFor: now, notes: "aniversário da Joana", createdAt: now, updatedAt: now });
    return result.insertId;
  }
  const code = async (value: string) => (await getDb())!.insert(phoneVerificationCodes).values({ phone: value, codeHash: "a:b", expiresAt: Date.now(), createdAt: Date.now() });
  const reservationRow = async (id: number) => (await (await getDb())!.select().from(tableReservations).where(eq(tableReservations.id, id)))[0]!;
  const codesOf = async (value: string) => (await getDb())!.select().from(phoneVerificationCodes).where(eq(phoneVerificationCodes.phone, value));
  const ids: number[] = [];

  afterAll(async () => {
    const db = (await getDb())!;
    for (const id of ids) await db.delete(tableReservations).where(eq(tableReservations.id, id));
    await db.delete(printJobs).where(eq(printJobs.orderId, orderId));
    await db.delete(orders).where(eq(orders.id, orderId));
    await db.delete(customers).where(eq(customers.id, customerId));
  });

  it("apaga os dados ligados ao cliente; falha do storage não altera o banco", async () => {
    const db = (await getDb())!;
    const now = Date.now();
    customerId = (await db.insert(customers).values({ phone, name: "Joana", createdAt: now, updatedAt: now }))[0].insertId;
    orderId = (await db.insert(orders).values({ publicCode: `L${stamp}`, customerId, customerName: "Joana", customerPhone: phone, fulfillmentType: "PICKUP", paymentMethod: "CASH", subtotalCents: 100, totalCents: 100, adminAttachmentUrl: "https://s3.test/orders/x/pix-joana.png", adminAttachmentLabel: "pix-joana.png", createdAt: now, updatedAt: now }))[0].insertId;
    await db.insert(printJobs).values({ orderId, receiptPayload: JSON.stringify({ customerName: "Joana", customerPhone: phone }), createdAt: now, updatedAt: now });
    await db.insert(orderChangeLogs).values({ orderId, changeType: "ATTACHMENT_UPDATED", details: JSON.stringify({ filename: "pix-joana.png" }), createdAt: now });
    const id = await reservation(phone);
    ids.push(id);
    await code(phone);

    mocks.storageDeletePrefix.mockRejectedValueOnce(new Error("storage fora do ar"));
    await expect(anonymizeCustomer(customerId)).rejects.toThrow("storage fora do ar");
    expect((await reservationRow(id)).customerName).toBe("Joana");

    await anonymizeCustomer(customerId);
    expect(mocks.storageDeletePrefix).toHaveBeenLastCalledWith(`orders/${orderId}/`);
    expect(await reservationRow(id)).toMatchObject({ customerName: "Cliente removido", customerPhone: `anon-${customerId}`, notes: null });
    expect((await db.select().from(orders).where(eq(orders.id, orderId)))[0]).toMatchObject({ customerName: "Cliente removido", adminAttachmentUrl: null, adminAttachmentLabel: null });
    expect(await db.select().from(printJobs).where(eq(printJobs.orderId, orderId))).toHaveLength(0);
    expect(await codesOf(phone)).toHaveLength(0);
  });

  it("anexo já trocado ou removido também é apagado do storage (o log lembra que houve)", async () => {
    mocks.storageDeletePrefix.mockClear();
    await anonymizeCustomer(customerId);
    expect(mocks.storageDeletePrefix).toHaveBeenCalledWith(`orders/${orderId}/`);
  });

  it("telefone sem cadastro também tem reserva e código apagados", async () => {
    const id = await reservation(loosePhone);
    ids.push(id);
    await code(loosePhone);
    await erasePhoneData(loosePhone);
    expect(await reservationRow(id)).toMatchObject({ customerName: "Cliente removido", customerPhone: "removido", notes: null });
    expect(await codesOf(loosePhone)).toHaveLength(0);
  });
});
