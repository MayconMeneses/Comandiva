import { KITCHEN_LATE_MINUTES, kitchenSince, type KitchenOrder } from "@/components/kitchen/KitchenCard";
import { useEffect, useState } from "react";

/** `queue` já vem do mais antigo pro mais novo. */
export function summarizeQueue(queue: KitchenOrder[], now: number) {
  const minutes = queue.map(order => Math.max(0, (now - kitchenSince(order)) / 60_000));
  return { total: queue.length, late: minutes.filter(value => value >= KITCHEN_LATE_MINUTES).length, longest: minutes.length ? Math.round(Math.max(...minutes)) : 0 };
}

/** Visão geral da fila: com muitos pedidos, nem todos cabem na tela da TV. */
export function KitchenIndicators({ queue }: { queue: KitchenOrder[] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(id); }, []);
  if (!queue.length) return null;
  const { total, late, longest } = summarizeQueue(queue, now);
  return <p className="flex flex-wrap items-center gap-2 text-lg font-semibold">
    <span className="rounded-lg bg-[#eee4d8] px-3 py-1">{total === 1 ? "1 pedido na fila" : `${total} pedidos na fila`}</span>
    <span className={`rounded-lg px-3 py-1 ${late ? "bg-[#a3261b] text-white" : "bg-[#eee4d8]"}`}>{late === 1 ? "1 atrasado" : late ? `${late} atrasados` : "Nenhum atrasado"}</span>
    <span className="rounded-lg bg-[#eee4d8] px-3 py-1">Maior espera: {longest} min</span>
  </p>;
}
