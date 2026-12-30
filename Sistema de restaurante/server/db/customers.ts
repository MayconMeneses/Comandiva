import { and, desc, eq, gte, inArray, isNotNull, notInArray, or } from "drizzle-orm";
import { customerAddresses, customerChangeLogs, customers, orderChangeLogs, orderItems, orders, payments, phoneVerificationCodes, printJobs, tableReservations } from "../../drizzle/schema";
import { storageDeletePrefix } from "../storage";
import { getDb } from "./client";

/**
 * Anonimiza um cliente (LGPD, art. 15/16) — nome/telefone/endereço trocados
 * por um valor anônimo, mas o histórico financeiro dos pedidos (itens,
 * valores, datas, status de pagamento) é preservado, é a parte que o Fisco
 * pode exigir dentro do prazo de retenção (ver shared/legal.ts). Usada tanto
 * pela varredura automática de inatividade (scripts/anonymize-inactive-customers.ts)
 * quanto pelo pedido de exclusão sob demanda (server/routers/dataRights.ts)
 * — um único lugar pra essa lógica, pra nunca divergir entre os dois casos.
 */
export async function anonymizeCustomer(customerId: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [customer] = await db.select({ phone: customers.phone }).from(customers).where(eq(customers.id, customerId)).limit(1);
  if (customer) await erasePersonalData(customer.phone, customerId);
}

/** Telefone sem cadastro de cliente ainda pode ter reserva, pedido ou código SMS guardado. */
export async function erasePhoneData(phone: string) {
  await erasePersonalData(phone);
}

/**
 * Pedido ainda sendo preparado ou entregue: apagar o endereço agora deixaria a
 * entrega sem destino. Parado há mais de um dia não conta — um pedido esquecido
 * aberto não pode impedir a exclusão para sempre.
 */
export async function hasOrderInProgress(phone: string, customerId?: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [row] = await db.select({ id: orders.id }).from(orders).where(and(
    ownOrdersOf(phone, customerId),
    notInArray(orders.status, ["COMPLETED", "CANCELLED"]),
    gte(orders.updatedAt, Date.now() - 24 * 60 * 60 * 1000),
  )).limit(1);
  return Boolean(row);
}

const ownOrdersOf = (phone: string, customerId?: number) => or(eq(orders.customerPhone, phone), customerId ? eq(orders.customerId, customerId) : undefined);

async function erasePersonalData(phone: string, customerId?: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const anonPhone = customerId ? `anon-${customerId}` : "removido";
  const now = Date.now();
  const orderIds = (await db.select({ id: orders.id }).from(orders).where(ownOrdersOf(phone, customerId))).map(row => row.id);

  // Os arquivos saem ANTES do banco: o storage não entra na transação, e se ele
  // falhar nada é alterado e o pedido de exclusão pode ser repetido (depois do
  // banco, o arquivo ficaria órfão e ninguém saberia que ele existe).
  if (orderIds.length) {
    const attached = await db.select({ id: orders.id }).from(orders).where(and(inArray(orders.id, orderIds), isNotNull(orders.adminAttachmentUrl)));
    const logged = await db.select({ id: orderChangeLogs.orderId }).from(orderChangeLogs).where(and(inArray(orderChangeLogs.orderId, orderIds), eq(orderChangeLogs.changeType, "ATTACHMENT_UPDATED")));
    for (const orderId of new Set([...attached, ...logged].map(row => row.id))) await storageDeletePrefix(`orders/${orderId}/`);
  }

  // Todas as escritas numa transação só — uma falha no meio deixando só o
  // `customers` anonimizado, mas os `orders` antigos ainda com nome/telefone/
  // endereço reais, seria justamente o cenário que essa função existe pra
  // evitar (exclusão LGPD "completa" que na prática ficou pela metade).
  await db.transaction(async tx => {
    if (customerId) {
      await tx.update(customers).set({ name: "Cliente removido", phone: anonPhone, phoneVerifiedAt: null, updatedAt: now }).where(eq(customers.id, customerId));
      await tx.delete(customerAddresses).where(eq(customerAddresses.customerId, customerId));
      await tx.delete(customerChangeLogs).where(eq(customerChangeLogs.customerId, customerId));
    }
    await tx.update(tableReservations).set({ customerName: "Cliente removido", customerPhone: anonPhone, notes: null, updatedAt: now }).where(eq(tableReservations.customerPhone, phone));
    await tx.delete(phoneVerificationCodes).where(eq(phoneVerificationCodes.phone, phone));
    if (!orderIds.length) return;
    // A comanda na fila de impressão é uma cópia inteira do pedido (nome, telefone, endereço).
    await tx.delete(printJobs).where(inArray(printJobs.orderId, orderIds));
    // Texto livre pode citar o cliente; valores, datas e situação ficam.
    await tx.update(orderItems).set({ note: null }).where(inArray(orderItems.orderId, orderIds));
    await tx.update(payments).set({ refundReason: null, updatedAt: now }).where(and(inArray(payments.orderId, orderIds), isNotNull(payments.refundReason)));
    await tx
      .update(orders)
      .set({
        customerName: "Cliente removido",
        customerPhone: anonPhone,
        customerNote: null,
        internalNote: null,
        deliveryPostalCode: null,
        deliveryStreet: null,
        deliveryNumber: null,
        deliveryComplement: null,
        deliveryNeighborhood: null,
        deliveryCity: null,
        deliveryState: null,
        deliveryReference: null,
        adminAttachmentUrl: null,
        adminAttachmentLabel: null,
        updatedAt: now,
      })
      .where(inArray(orders.id, orderIds));
  });
}

export async function getCustomerByPhone(phone: string) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [customer] = await db.select().from(customers).where(eq(customers.phone, phone)).limit(1);
  if (!customer) return undefined;
  const addresses = await db
    .select()
    .from(customerAddresses)
    .where(eq(customerAddresses.customerId, customer.id))
    .orderBy(desc(customerAddresses.isDefault), desc(customerAddresses.updatedAt));
  return { ...customer, addresses };
}

/**
 * O aparelho prova que o telefone é dele com o código de um pedido anterior já
 * CONCLUÍDO. Só ter um código não basta: qualquer um faz um pedido falso com o
 * telefone de outra pessoa e recebe o código dele.
 */
export async function hasCompletedOrderWithCode(phone: string, codes: string[]) {
  if (!codes.length) return false;
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [order] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.customerPhone, phone), eq(orders.status, "COMPLETED"), inArray(orders.publicCode, codes)))
    .limit(1);
  return Boolean(order);
}

/**
 * Cria o cliente; um cadastro que já existe só muda com `overwrite` (equipe
 * logada ou aparelho que provou ser o dono). O nome e o endereço de cada pedido
 * ficam gravados no próprio pedido, não dependem deste cadastro.
 */
export async function saveCustomerProfile(input: {
  overwrite?: boolean;
  phone: string;
  name: string;
  address?: {
    postalCode?: string;
    street: string;
    number: string;
    complement?: string;
    neighborhood: string;
    city: string;
    state: string;
    reference?: string;
  };
}) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const now = Date.now();
  const found = await getCustomerByPhone(input.phone);
  let customerId: number;
  if (found) {
    if (!input.overwrite) return found;
    customerId = found.id;
    await db.update(customers).set({ name: input.name, updatedAt: now }).where(eq(customers.id, customerId));
    await db.insert(customerChangeLogs).values({
      customerId,
      changeType: "PROFILE_UPDATED",
      details: JSON.stringify({ source: "checkout" }),
      createdAt: now,
    });
  } else {
    // customers.phone tem unique index — dois checkouts quase simultâneos
    // pro mesmo telefone (duplo clique, duas abas) podem ambos passar pelo
    // getCustomerByPhone acima achando "não existe" e colidir aqui. Sem
    // tratar, o segundo propagava um erro cru de banco pro cliente final em
    // vez de reaproveitar o registro que o primeiro acabou de criar — mesmo
    // padrão de ER_DUP_ENTRY já usado em insertPricedOrder (server/routers/order.ts).
    try {
      const result = await db.insert(customers).values({
        phone: input.phone,
        name: input.name,
        createdAt: now,
        updatedAt: now,
      });
      customerId = Number(result[0].insertId);
      await db.insert(customerChangeLogs).values({
        customerId,
        changeType: "PROFILE_CREATED",
        details: JSON.stringify({ source: "checkout" }),
        createdAt: now,
      });
    } catch (error) {
      const errorCode = (error as { code?: string; cause?: { code?: string } })?.cause?.code ?? (error as { code?: string })?.code;
      if (errorCode !== "ER_DUP_ENTRY") throw error;
      const raceWinner = await getCustomerByPhone(input.phone);
      if (!raceWinner) throw error;
      if (!input.overwrite) return raceWinner;
      customerId = raceWinner.id;
      await db.update(customers).set({ name: input.name, updatedAt: now }).where(eq(customers.id, customerId));
    }
  }

  if (input.address) {
    const address = input.address;
    const [existing] = await db
      .select()
      .from(customerAddresses)
      .where(and(eq(customerAddresses.customerId, customerId), eq(customerAddresses.isDefault, true)))
      .limit(1);
    const values = {
      recipientName: input.name,
      postalCode: address.postalCode || null,
      street: address.street,
      number: address.number,
      complement: address.complement || null,
      neighborhood: address.neighborhood,
      city: address.city,
      state: address.state,
      reference: address.reference || null,
      updatedAt: now,
    };
    if (existing) {
      await db.update(customerAddresses).set(values).where(eq(customerAddresses.id, existing.id));
    } else {
      await db.insert(customerAddresses).values({
        customerId,
        label: "Principal",
        isDefault: true,
        createdAt: now,
        ...values,
      });
    }
  }
  return getCustomerByPhone(input.phone);
}
