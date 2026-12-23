import type { KitchenOrder } from "@/components/kitchen/KitchenCard";
import { orderPlace, type KitchenFeedback } from "@/hooks/useKitchenReady";
import { kitchenNumber } from "@shared/orderDomain";

/** Aceitar já põe o pedido na fila de preparo: a única ação da cozinha é "pronto". */
const STATUS_LABEL: Record<string, string> = { ACCEPTED: "Aceito", PREPARING: "Em preparo" };
const TONE = { ok: "bg-[#2f6b43]", error: "bg-[#a3261b]", waiting: "bg-[#17120e]" } as const;

/** Faixa fixa no rodapé: o que está sendo digitado (com a conferência do pedido) e o resultado. */
export function KitchenKeypadBar({ typed, queue, feedback, onUndo }: { typed: string; queue: KitchenOrder[]; feedback: KitchenFeedback | null; onUndo?: () => void }) {
  const match = typed ? queue.find(order => kitchenNumber(order.id) === Number(typed)) : undefined;
  const tone = typed || !feedback ? "waiting" : feedback.tone;
  return <div role="status" className={`fixed inset-x-0 bottom-0 z-20 text-white ${TONE[tone]}`}><div className="flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
    {typed ? <><span className="text-4xl font-bold tabular-nums">{typed}</span><span className="text-xl font-semibold">{match ? `${orderPlace(match)} · ${STATUS_LABEL[match.status] ?? match.status} · Enter marca como pronto` : "Não está na fila"}</span></>
      : feedback ? <><span className="text-2xl font-bold">{feedback.text}</span>{feedback.canUndo && (onUndo ? <button type="button" onClick={onUndo} className="min-h-11 rounded-xl border border-white/60 px-4 text-base font-semibold">Desfazer</button> : <span className="text-lg">Errou? Aperte − para desfazer</span>)}</>
      : <span className="text-lg">Terminou? Digite o número do pedido e aperte Enter.</span>}
  </div></div>;
}
