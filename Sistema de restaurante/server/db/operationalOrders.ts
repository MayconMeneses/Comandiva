import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { orderItemAddons, orderItems, orders, payments, restaurantTables, tableSessions } from "../../drizzle/schema";
import { getDb, type Db } from "./client";

/** Status em que o pedido ainda exige trabalho da equipe (cozinha, balcão ou entrega). */
export const ACTIVE_ORDER_STATUSES = ["PENDING", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP"] as const;

/** Por quanto tempo um cancelamento continua sendo avisado na tela da cozinha (2 min, decisão do dono em 2026-12-22). */
export const CANCELLATION_NOTICE_MS = 2 * 60 * 1000;

// Rede de segurança contra uma base cheia de pedidos esquecidos em aberto, não
// uma paginação: só conta pedido ATIVO, então concluído/cancelado nunca ocupa vaga.
const ACTIVE_ORDERS_SAFETY_LIMIT = 500;

// Só o que as telas operacionais mostram: endereço, valores e dados da cobrança,
// histórico e logs ficam de fora (do pagamento só vão forma e situação) porque esta resposta também é gravada no aparelho (cache offline).
const operationalColumns = {
  id: orders.id,
  publicCode: orders.publicCode,
  customerName: orders.customerName,
  customerPhone: orders.customerPhone,
  fulfillmentType: orders.fulfillmentType,
  origin: orders.origin,
  status: orders.status,
  totalCents: orders.totalCents,
  customerNote: orders.customerNote,
  createdAt: orders.createdAt,
  acceptedAt: orders.acceptedAt,
  preparingAt: orders.preparingAt,
  readyAt: orders.readyAt,
  tableLabel: restaurantTables.label,
  paymentState: payments.status,
  paymentMethod: payments.method,
  // Cobrança criada no gateway: só o administrador registra o recebimento na mão.
  paymentByGateway: sql<number>`${payments.providerReference} IS NOT NULL`.mapWith(Boolean),
};

async function loadItemsByOrderId(db: Db, orderIds: number[]) {
  const items = orderIds.length
    ? await db.select({ id: orderItems.id, orderId: orderItems.orderId, productName: orderItems.productName, quantity: orderItems.quantity, note: orderItems.note }).from(orderItems).where(inArray(orderItems.orderId, orderIds))
    : [];
  const addons = items.length
    ? await db.select({ id: orderItemAddons.id, orderItemId: orderItemAddons.orderItemId, addonOptionName: orderItemAddons.addonOptionName }).from(orderItemAddons).where(inArray(orderItemAddons.orderItemId, items.map(item => item.id)))
    : [];
  return (orderId: number) => items
    .filter(item => item.orderId === orderId)
    .map(item => ({ id: item.id, productName: item.productName, quantity: item.quantity, note: item.note, addons: addons.filter(addon => addon.orderItemId === item.id).map(({ id, addonOptionName }) => ({ id, addonOptionName })) }));
}

/**
 * Todos os pedidos ativos, por status — nunca "os N mais novos de qualquer
 * status": com esse corte, um dia cheio de pedidos já concluídos empurrava pra
 * fora justamente o pedido em aberto mais antigo (o mais atrasado).
 */
export async function getOperationalOrders() {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const rows = await db
    .select(operationalColumns)
    .from(orders)
    .leftJoin(tableSessions, eq(tableSessions.id, orders.tableSessionId))
    .leftJoin(restaurantTables, eq(restaurantTables.id, tableSessions.tableId))
    .leftJoin(payments, eq(payments.orderId, orders.id))
    .where(and(isNull(orders.archivedAt), inArray(orders.status, ACTIVE_ORDER_STATUSES)))
    .orderBy(desc(orders.createdAt))
    .limit(ACTIVE_ORDERS_SAFETY_LIMIT);
  const itemsOf = await loadItemsByOrderId(db, rows.map(row => row.id));
  return rows.map(row => ({ ...row, items: itemsOf(row.id) }));
}

/** Pedidos que a cozinha já tinha recebido (aceitos) e foram cancelados há pouco — sem isso o card só sumia da fila. */
export async function getRecentCancellations(now: number = Date.now()) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const rows = await db
    .select({ id: orders.id, publicCode: orders.publicCode, customerName: orders.customerName, tableLabel: restaurantTables.label, cancelledAt: orders.cancelledAt })
    .from(orders)
    .leftJoin(tableSessions, eq(tableSessions.id, orders.tableSessionId))
    .leftJoin(restaurantTables, eq(restaurantTables.id, tableSessions.tableId))
    .where(and(eq(orders.status, "CANCELLED"), isNotNull(orders.acceptedAt), gte(orders.cancelledAt, now - CANCELLATION_NOTICE_MS)))
    .orderBy(desc(orders.cancelledAt))
    .limit(20);
  const itemsOf = await loadItemsByOrderId(db, rows.map(row => row.id));
  return rows.map(row => ({ ...row, items: itemsOf(row.id).map(({ id, productName, quantity }) => ({ id, productName, quantity })) }));
}
