import { money } from "@/lib/money";
import { ShoppingBag } from "lucide-react";

/** Botão laranja que só aparece quando já há algo no pedido. */
export default function OrderButton({ itemCount, totalCents, onClick }: { itemCount: number; totalCents: number; onClick: () => void }) {
  if (!itemCount) return null;
  return <button type="button" className="sf-order" onClick={onClick}><span className="sf-bag" key={itemCount}><ShoppingBag /><b>{itemCount}</b></span><span>Ver pedido</span><span className="sf-num">{money(totalCents)}</span></button>;
}
