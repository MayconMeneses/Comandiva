import { getOperationalOrders, getRecentCancellations } from "./operationalOrders";

/** Na TV, à vista de todos, só o primeiro nome. */
export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? "";
}

type OperationalOrder = Awaited<ReturnType<typeof getOperationalOrders>>[number];

/** Campo a campo, de propósito: telefone, valores e nome completo não podem chegar à TV por um campo novo na consulta. */
export function toKitchenDeviceOrder(order: OperationalOrder) {
  return {
    id: order.id,
    customerName: firstName(order.customerName),
    fulfillmentType: order.fulfillmentType,
    status: order.status,
    customerNote: order.customerNote,
    createdAt: order.createdAt,
    acceptedAt: order.acceptedAt,
    preparingAt: order.preparingAt,
    readyAt: order.readyAt,
    tableLabel: order.tableLabel,
    items: order.items,
  };
}

/** Fila da cozinha para a TV: aceitos e ainda não prontos, do mais antigo para o mais novo. */
export async function getKitchenDeviceQueue() {
  const [orders, cancellations] = await Promise.all([getOperationalOrders(), getRecentCancellations()]);
  return {
    orders: orders.filter(order => (order.status === "ACCEPTED" || order.status === "PREPARING") && !order.readyAt).sort((a, b) => a.createdAt - b.createdAt).map(toKitchenDeviceOrder),
    recentCancellations: cancellations.map(order => ({ id: order.id, customerName: firstName(order.customerName), tableLabel: order.tableLabel, items: order.items })),
  };
}
