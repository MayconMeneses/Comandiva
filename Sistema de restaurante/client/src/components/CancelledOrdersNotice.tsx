import { Button } from "@/components/ui/button";
import { kitchenNumber } from "@shared/orderDomain";
import { OctagonX } from "lucide-react";

export type CancelledOrder = { id: number; customerName: string; tableLabel: string | null; items: Array<{ id: number; productName: string; quantity: number }> };

/** Avisa a cozinha pra parar um preparo — antes o pedido cancelado apenas sumia da fila. Na TV não há botão: o aviso some sozinho. */
export function CancelledOrdersNotice({ orders, onDismiss }: { orders: CancelledOrder[]; onDismiss?: (orderId: number) => void }) {
  if (!orders.length) return null;
  return <div role="alert" className="mb-6 space-y-3">{orders.map(order => <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-red-900">
    <div className="flex min-w-0 items-start gap-3"><OctagonX className="mt-0.5 h-6 w-6 shrink-0" /><div><p className="font-bold">Cancelado, não preparar: nº {kitchenNumber(order.id)}, {order.tableLabel ?? order.customerName}</p><p className="mt-0.5 text-sm">{order.items.map(item => `${item.quantity}× ${item.productName}`).join(" · ")}</p></div></div>
    {onDismiss && <Button variant="outline" onClick={() => onDismiss(order.id)} className="h-10 rounded-xl border-red-300 bg-white text-red-800 hover:bg-red-100">Entendi</Button>}
  </div>)}</div>;
}
