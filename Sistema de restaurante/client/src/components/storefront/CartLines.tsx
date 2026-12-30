import { type CartItem, useCart } from "@/contexts/CartContext";
import { useCartDiscount } from "@/hooks/useCartDiscount";
import { money } from "@/lib/money";
import Photo from "./Photo";
import Quantity from "./Quantity";

/** O que está no pedido, com foto, quantidade e total já com o desconto da promoção. */
export default function CartLines({ onEdit, totalNote }: { onEdit: (item: CartItem) => void; totalNote?: string }) {
  const { items, subtotalCents, updateQuantity } = useCart();
  const { discountCents } = useCartDiscount(items);
  if (!items.length) return <p>Toque no + de um produto para começar.</p>;
  return <>{items.map(item => {
    const unit = item.basePriceCents + item.addons.reduce((sum, addon) => sum + addon.priceCents, 0);
    return <div className="sf-line" key={item.id}><Photo src={item.imageUrl} /><div><h3>{item.name}</h3>{item.addons.length > 0 && <small>{item.addons.map(addon => addon.name).join(", ")}</small>}{item.note && <small>“{item.note}”</small>}</div><span className="sf-num">{money(unit * item.quantity)}</span>
      <div className="sf-line-tools"><Quantity value={item.quantity} onChange={value => updateQuantity(item.id, value)} of={item.name} /><button type="button" className="sf-link" aria-label={`Mudar ${item.name}`} onClick={() => onEdit(item)}>Mudar</button></div></div>;
  })}
    {discountCents > 0 && <div className="sf-extra" data-good="true"><span>Desconto da promoção</span><span className="sf-num">− {money(discountCents)}</span></div>}
    <div className="sf-total"><span>Total{totalNote && <small>{totalNote}</small>}</span><span className="sf-num">{money(subtotalCents - discountCents)}</span></div>
  </>;
}
