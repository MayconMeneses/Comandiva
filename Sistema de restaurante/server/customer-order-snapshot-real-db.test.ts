import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { categories, customerAddresses, customerChangeLogs, customers, orderItems, orders, payments, products } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

// Configurações da loja por mock: a linha real é compartilhada com os outros testes.
vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getStoreSettings: vi.fn(async () => ({ isAcceptingOrders: true, minimumOrderCents: 0, deliveryFeeCents: 0, estimatedDeliveryMin: 30, estimatedDeliveryMax: 50 })),
}));
import { anonymizeCustomer, getCustomerByPhone } from "./db/customers";
import { getDb } from "./db/client";
import { getOrderWithDetails } from "./db/orders";
import { orderRouter } from "./routers/order";

/** Pedido anônimo não reescreve cadastro alheio; o pedido guarda o que foi digitado nele (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("cadastro do cliente x dados do pedido", () => {
  const phone = `86${String(Date.now()).slice(-9)}`;
  const ids: number[] = [];
  let categoryId = 0;
  let productId = 0;

  const caller = (role?: "admin") => orderRouter.createCaller({ user: role ? { id: 1, role } : null, req: { ip: "203.0.113.140", protocol: "https", headers: {} }, res: {} } as unknown as TrpcContext);
  const address = (street: string) => ({ street, number: "10", neighborhood: "Centro", city: "Croatá", state: "CE" });
  let sequence = 0;
  async function create(name: string, street: string, extra: { ownerProofCodes?: string[] } = {}, role?: "admin") {
    const result = await caller(role).create({ items: [{ productId, quantity: 1, addonOptionIds: [] }], fulfillmentType: "DELIVERY", paymentMethod: "CASH", customer: { name, phone }, address: address(street), operationId: `snap-${phone}-${sequence++}`, ...extra });
    ids.push(result.orderId);
    return result;
  }
  const profile = async () => { const customer = (await getCustomerByPhone(phone))!; return [customer.name, customer.addresses[0]?.street]; };

  beforeAll(async () => {
    const db = (await getDb())!;
    const now = Date.now();
    categoryId = Number((await db.insert(categories).values({ name: `Snap ${now}`, slug: `snap-${now}`, createdAt: now, updatedAt: now } as never))[0].insertId);
    productId = Number((await db.insert(products).values({ categoryId, name: "Item snap", slug: `item-snap-${now}`, priceCents: 1000, createdAt: now, updatedAt: now } as never))[0].insertId);
  });

  afterAll(async () => {
    const db = (await getDb())!;
    if (ids.length) {
      const [first] = await db.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, ids[0]!));
      await db.delete(payments).where(inArray(payments.orderId, ids));
      await db.delete(orderItems).where(inArray(orderItems.orderId, ids));
      await db.delete(orders).where(inArray(orders.id, ids));
      if (first) {
        await db.delete(customerChangeLogs).where(eq(customerChangeLogs.customerId, first.customerId));
        await db.delete(customerAddresses).where(eq(customerAddresses.customerId, first.customerId));
        await db.delete(customers).where(eq(customers.id, first.customerId));
      }
    }
    await db.delete(products).where(eq(products.id, productId));
    await db.delete(categories).where(eq(categories.id, categoryId));
  });

  it("anônimo não sobrescreve, o pedido leva o endereço digitado, e a prova só vale com pedido concluído", async () => {
    const db = (await getDb())!;
    const first = await create("Maria Dona", "Rua da Maria");

    const second = await create("Outra Pessoa", "Rua do Estranho");
    expect(await profile()).toEqual(["Maria Dona", "Rua da Maria"]);
    expect(await getOrderWithDetails(second.orderId)).toMatchObject({ customerName: "Outra Pessoa", deliveryStreet: "Rua do Estranho" });

    // O código de um pedido ainda não concluído (pode ser falso) não prova nada.
    await create("Outra Pessoa", "Rua do Estranho", { ownerProofCodes: [second.publicCode] });
    expect(await profile()).toEqual(["Maria Dona", "Rua da Maria"]);

    await db.update(orders).set({ status: "COMPLETED" }).where(and(eq(orders.id, first.orderId)));
    await create("Maria Nova", "Rua Nova", { ownerProofCodes: [first.publicCode] });
    expect(await profile()).toEqual(["Maria Nova", "Rua Nova"]);

    await create("Maria Balcão", "Rua do Balcão", {}, "admin");
    expect(await profile()).toEqual(["Maria Balcão", "Rua do Balcão"]);

    // Exclusão LGPD: o que ficou gravado em cada pedido também é anonimizado.
    const [row] = await db.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, second.orderId));
    await anonymizeCustomer(row!.customerId);
    expect(await getOrderWithDetails(second.orderId)).toMatchObject({ customerName: "Cliente removido", deliveryStreet: null });
  });
});
