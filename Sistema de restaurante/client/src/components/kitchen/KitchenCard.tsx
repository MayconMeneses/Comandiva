import { OrderItemLines } from "@/components/OrderItemLines";
import { PrepTimeProgress } from "@/components/PrepTimeProgress";
import { Button } from "@/components/ui/button";
import { kitchenNumber } from "@shared/orderDomain";
import { Check, Clock3, MessageSquareWarning } from "lucide-react";
import { memo } from "react";

export type KitchenOrder = { id: number; publicCode: string; customerName: string; fulfillmentType: "DELIVERY" | "PICKUP" | "DINE_IN"; tableLabel: string | null; status: string; createdAt: number; acceptedAt: number | null; preparingAt: number | null; readyAt?: number | null; customerNote: string | null; items: Array<{ id: number; productName: string; quantity: number; note: string | null; addons?: Array<{ id: number; addonOptionName: string }> }> };

/** Mesma regra de atraso que o Painel já usava para a produção. */
export const KITCHEN_LATE_MINUTES = 40;
export function kitchenSince(order: Pick<KitchenOrder, "preparingAt" | "acceptedAt" | "createdAt">) {
  return order.preparingAt ?? order.acceptedAt ?? order.createdAt;
}

const FULFILLMENT_LABEL = { DELIVERY: "Entrega", PICKUP: "Retirada", DINE_IN: "Mesa" } as const;
/** Entrega embala, mesa vai no prato: a cozinha precisa ver a diferença de longe. O texto continua dizendo tudo. */
const FULFILLMENT_TONE = { DELIVERY: "bg-[#1f4e79] text-white", PICKUP: "bg-[#eee4d8] text-[#3a2e24]", DINE_IN: "bg-[#2f6b43] text-white" } as const;

/**
 * Cartão da TV da cozinha: só leitura. `onReady` existe apenas no modo de toque
 * (tablet). `memo`: digitar no teclado não pode redesenhar a fila inteira — um
 * TV Stick é bem mais lento que um computador.
 */
export const KitchenCard = memo(function KitchenCard({ order, isNew = false, onReady }: { order: KitchenOrder; isNew?: boolean; onReady?: (order: KitchenOrder) => void }) {
  const itemNotes = order.items.filter(item => item.note);
  return <article className={`flex flex-col rounded-2xl border bg-[#fffdf8] p-4 shadow-[0_8px_20px_rgba(53,34,17,.06)] sm:p-5 ${isNew ? "border-primary ring-2 ring-primary" : "border-[#e3d6c6]"}`}>
    <div className="flex items-start gap-4">
      <span aria-label={`Número ${kitchenNumber(order.id)}`} className="grid min-w-16 shrink-0 place-items-center rounded-xl bg-[#17120e] px-3 py-2 font-sans text-4xl font-bold tabular-nums text-white">{kitchenNumber(order.id)}</span>
      <div className="min-w-0 flex-1">
        <h3 className="break-words font-display text-2xl font-bold leading-7 text-[#241b16]">{order.fulfillmentType === "DINE_IN" && order.tableLabel ? order.tableLabel : order.customerName}</h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-[#6f6052]"><span className={`rounded-md px-2 py-0.5 text-base font-bold ${FULFILLMENT_TONE[order.fulfillmentType]}`}>{FULFILLMENT_LABEL[order.fulfillmentType]}</span><span className="flex items-center gap-1 font-normal"><Clock3 className="h-3.5 w-3.5" />{new Date(order.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>{isNew && <span className="rounded-md bg-primary px-1.5 py-0.5 text-xs text-white">Novo</span>}</p>
      </div>
    </div>
    <div className="mt-3"><PrepTimeProgress since={kitchenSince(order)} size="lg" label="Produção" orangeAtMinutes={20} redAtMinutes={KITCHEN_LATE_MINUTES} /></div>
    <div className="mt-3 border-t border-[#eee4d8] pt-3"><OrderItemLines items={order.items} size="lg" /></div>
    {(order.customerNote || itemNotes.length > 0) && <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-base font-semibold text-amber-900"><MessageSquareWarning className="mt-1 h-4 w-4 shrink-0" /><div className="space-y-1">{order.customerNote && <p>{order.customerNote}</p>}{itemNotes.map(item => <p key={item.id}>{item.productName}: {item.note}</p>)}</div></div>}
    {onReady && <div className="mt-auto pt-4"><Button onClick={() => onReady(order)} className="h-14 w-full rounded-xl bg-[#2f6b43] text-lg hover:bg-[#25563a]"><Check className="mr-2 h-5 w-5" />Pronto</Button></div>}
  </article>;
});
