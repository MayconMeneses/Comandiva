import Sheet from "@/components/storefront/Sheet";
import { money } from "@/lib/money";
import type { ReactNode } from "react";

const STATUS_LABEL: Record<string, string> = { PENDING: "Aguardando a cozinha aceitar", ACCEPTED: "Aceito pela cozinha", PREPARING: "Fazendo", READY_FOR_PICKUP: "Pronto, a caminho da mesa", COMPLETED: "Servido", CANCELLED: "Cancelado" };
export type TableRound = { id: number; status: string; totalCents: number; items: Array<{ id: number; productName: string; quantity: number }> };

/** Tudo o que a mesa já pediu, em que ponto está, e o botão de pedir a conta. */
export default function BillSheet({ rounds, pending, totalCents, balanceDueCents, billLabel, billDisabled, onRequestBill, onClose }: { rounds: TableRound[]; pending: ReactNode; totalCents: number; balanceDueCents: number; billLabel: string; billDisabled: boolean; onRequestBill: () => void; onClose: () => void }) {
  return <Sheet title="Conta da mesa" onClose={onClose} footer={<button type="button" className="sf-main sf-main-center" disabled={billDisabled} onClick={onRequestBill}>{billLabel}</button>}>
    {pending}
    {!rounds.length && !pending && <p>Nada pedido ainda. O que você enviar para a cozinha aparece aqui.</p>}
    {rounds.map(round => <div className="sf-round" key={round.id} data-status={round.status}><b>{STATUS_LABEL[round.status] ?? round.status}</b><span className="sf-num">{money(round.totalCents)}</span><p>{round.items.map(item => `${item.quantity}x ${item.productName}`).join(", ")}</p></div>)}
    {rounds.length > 0 && <>
      {balanceDueCents !== totalCents && <><div className="sf-extra"><span>Total</span><span className="sf-num">{money(totalCents)}</span></div><div className="sf-extra" data-good="true"><span>Já pago</span><span className="sf-num">{money(totalCents - balanceDueCents)}</span></div></>}
      <div className="sf-total"><span>{balanceDueCents !== totalCents ? "Falta pagar" : "Total"}</span><span className="sf-num">{money(balanceDueCents)}</span></div>
    </>}
  </Sheet>;
}
