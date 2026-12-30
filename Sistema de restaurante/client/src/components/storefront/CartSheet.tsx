import { type CartItem, useCart } from "@/contexts/CartContext";
import { useCartDiscount } from "@/hooks/useCartDiscount";
import { money } from "@/lib/money";
import { useLocation } from "wouter";
import Photo from "./Photo";
import Quantity from "./Quantity";
import Sheet from "./Sheet";

export default function CartSheet({ onClose, deliveryFeeCents, minimumOrderCents, onEdit }: { onClose: () => void; deliveryFeeCents: number; minimumOrderCents: number; onEdit: (item: CartItem) => void }) {
  const [, setLocation] = useLocation();
  const { items, subtotalCents, updateQuantity } = useCart();
  const { discountCents } = useCartDiscount(items);
  const lacking = minimumOrderCents - subtotalCents;
  return <Sheet title="Seu pedido" onClose={onClose} footer={<button type="button" className="sf-main" style={{ justifyContent: "center" }} onClick={() => (items.length ? setLocation("/checkout") : onClose())}>{items.length ? "Continuar" : "Voltar ao cardápio"}</button>}>
    {!items.length && <p>Toque no + de um produto para começar.</p>}
    {items.map(item => {
      const unit = item.basePriceCents + item.addons.reduce((sum, addon) => sum + addon.priceCents, 0);
      return <div className="sf-line" key={item.id}><Photo src={item.imageUrl} /><div><h3>{item.name}</h3>{item.addons.length > 0 && <small>{item.addons.map(addon => addon.name).join(", ")}</small>}{item.note && <small>“{item.note}”</small>}</div><span className="sf-num">{money(unit * item.quantity)}</span>
        <div className="sf-line-tools"><Quantity value={item.quantity} onChange={value => updateQuantity(item.id, value)} of={item.name} /><button type="button" className="sf-link" aria-label={`Mudar ${item.name}`} onClick={() => onEdit(item)}>Mudar</button></div></div>;
    })}
    {items.length > 0 && <>
      {discountCents > 0 && <div className="sf-extra" data-good="true"><span>Desconto da promoção</span><span className="sf-num">− {money(discountCents)}</span></div>}
      <div className="sf-total"><span>Total<small>{deliveryFeeCents ? `mais ${money(deliveryFeeCents)} se for entrega` : "sem a entrega"}</small></span><span className="sf-num">{money(subtotalCents - discountCents)}</span></div>
      {lacking > 0 && <p>O pedido mínimo é {money(minimumOrderCents)}. Faltam {money(lacking)}.</p>}
    </>}
  </Sheet>;
}
