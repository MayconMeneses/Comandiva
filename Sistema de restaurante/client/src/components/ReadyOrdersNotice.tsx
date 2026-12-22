import { Button } from "@/components/ui/button";
import { useOrderStatusOfflineQueue } from "@/hooks/useOrderStatusOfflineQueue";
import { getDeviceId } from "@/lib/deviceId";
import { trpc } from "@/lib/trpc";
import { kitchenNumber } from "@shared/orderDomain";
import { BellRing } from "lucide-react";
import { toast } from "sonner";

export type ReadyOrder = { id: number; customerName: string; tableLabel: string | null; fulfillmentType: "DELIVERY" | "PICKUP" | "DINE_IN"; status: string; readyAt?: number | null };

const READY_STEP = {
  DINE_IN: { text: "pronto para servir", next: "COMPLETED", label: "Marcar como servido" },
  PICKUP: { text: "pronto para retirada", next: "COMPLETED", label: "Concluir retirada" },
  DELIVERY: { text: "pronto, aguardando entregador", next: "OUT_FOR_DELIVERY", label: "Enviar para entrega" },
} as const;

/** Pronto na cozinha e ainda parado no balcão: espera uma ação do atendente. */
export function isWaitingForAttendant(order: Pick<ReadyOrder, "status" | "readyAt">) {
  return Boolean(order.readyAt) && (order.status === "READY_FOR_PICKUP" || order.status === "PREPARING");
}

function ReadyOrderRow({ order }: { order: ReadyOrder }) {
  const utils = trpc.useUtils();
  const step = READY_STEP[order.fulfillmentType];
  const updateStatus = trpc.admin.updateOrderStatus.useMutation({
    ...useOrderStatusOfflineQueue(order.id),
    onSuccess: () => void utils.admin.operationalSnapshot.invalidate(),
    onError: error => { void utils.admin.operationalSnapshot.invalidate(); toast.error(error.message); },
  });
  return <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3">
    <p className="min-w-0 text-base"><strong>{order.fulfillmentType === "DINE_IN" && order.tableLabel ? order.tableLabel : order.customerName}</strong>: {step.text} <span className="text-sm text-[#4d6b57]">(nº {kitchenNumber(order.id)}, às {new Date(order.readyAt!).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })})</span></p>
    <Button disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ orderId: order.id, status: step.next, expectedStatus: order.status as "READY_FOR_PICKUP" | "PREPARING", deviceId: getDeviceId() })} className="h-11 rounded-xl bg-[#2f6b43] hover:bg-[#25563a]">{updateStatus.isPending ? "Atualizando…" : step.label}</Button>
  </li>;
}

/** Topo do painel do atendente, fora da seção recolhível: a cozinha avisou que terminou. */
export function ReadyOrdersNotice({ orders }: { orders: ReadyOrder[] }) {
  if (!orders.length) return null;
  return <section role="status" className="mb-6 rounded-2xl border-2 border-[#2f6b43] bg-[#e6f3ea] p-4 text-[#1d3b28]">
    <h2 className="flex items-center gap-2 text-lg font-bold"><BellRing className="h-5 w-5" />{orders.length === 1 ? "1 pedido pronto na cozinha" : `${orders.length} pedidos prontos na cozinha`}</h2>
    <ul className="mt-3 space-y-2">{orders.map(order => <ReadyOrderRow key={order.id} order={order} />)}</ul>
  </section>;
}
