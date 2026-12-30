import { canSpeak, speak, stopSpeaking } from "@/lib/speak";
import { Bike, ChefHat, CircleX, House, type LucideIcon, ReceiptText, Store, Utensils, Volume2 } from "lucide-react";
import { useEffect } from "react";

type TrackedOrder = { status: string; fulfillmentType: string; createdAt: number | string | Date; history: Array<{ id: number; status: string; createdAt: number | string | Date }> };
const STAGE: Record<string, number> = { PENDING: 0, ACCEPTED: 0, PREPARING: 1, OUT_FOR_DELIVERY: 2, READY_FOR_PICKUP: 2, COMPLETED: 3 };
const time = (value: number | string | Date) => new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** As quatro etapas do pedido, com as palavras de cada forma de receber. */
function orderSteps(order: TrackedOrder): Array<{ label: string; icon: LucideIcon }> {
  const received = { label: order.status === "PENDING" ? "Pedido recebido" : "Pedido aceito", icon: ReceiptText };
  const cooking = { label: "Fazendo sua comida", icon: ChefHat };
  if (order.fulfillmentType === "DELIVERY") return [received, cooking, { label: order.status === "READY_FOR_PICKUP" ? "Pronto, esperando sair" : "Saiu para entrega", icon: Bike }, { label: "Chegou", icon: House }];
  if (order.fulfillmentType === "DINE_IN") return [received, cooking, { label: "Pronto", icon: Utensils }, { label: "Servido", icon: Utensils }];
  return [received, cooking, { label: "Pronto para retirada", icon: Store }, { label: "Retirado", icon: Store }];
}

/** Em que etapa o pedido está, em poucas palavras. */
export const orderStageLabel = (order: TrackedOrder) => (order.status === "CANCELLED" ? "Pedido cancelado" : orderSteps(order)[STAGE[order.status] ?? 0]!.label);

export default function OrderSteps({ order }: { order: TrackedOrder }) {
  useEffect(() => stopSpeaking, []);
  if (order.status === "CANCELLED") return <section className="sf-step"><p className="sf-cancelled" role="status"><CircleX />Pedido cancelado</p><p>Fale com o restaurante se tiver dúvida.</p></section>;
  const steps = orderSteps(order);
  const current = STAGE[order.status] ?? 0;
  const timeOf = (stage: number) => order.history.filter(entry => STAGE[entry.status] === stage).at(-1)?.createdAt;
  return <section className="sf-step"><div role="status"><h2>{steps[current]!.label}</h2></div>
    {canSpeak() && <button type="button" className="sf-listen" onClick={() => speak(`Seu pedido: ${steps[current]!.label}.`)}><Volume2 />Ouvir</button>}
    <ol className="sf-steps">{steps.map(({ label, icon: Icon }, stage) => {
      const reached = stage <= current ? timeOf(stage) : undefined;
      return <li key={label} data-state={stage < current ? "done" : stage === current ? "now" : "next"} aria-current={stage === current ? "step" : undefined}><i><Icon /></i><span>{label}</span>{reached !== undefined && <small className="sf-num">{time(reached)}</small>}</li>;
    })}</ol>
  </section>;
}
