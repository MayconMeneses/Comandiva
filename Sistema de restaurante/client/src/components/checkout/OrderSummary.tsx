import Photo from "@/components/storefront/Photo";
import type { CartItem } from "@/contexts/CartContext";
import { money } from "@/lib/money";

export default function OrderSummary({ items, subtotalCents, discountCents, delivery, totalCents }: { items: CartItem[]; subtotalCents: number; discountCents: number; delivery: { feeCents: number; area?: string; pending: boolean } | null; totalCents: number }) {
  return <section className="sf-step sf-summary"><h2>Seu pedido</h2>
    {items.map(item => <div className="sf-line" key={item.id}><Photo src={item.imageUrl} /><div><h3>{item.quantity}x {item.name}</h3>{item.addons.length > 0 && <small>{item.addons.map(addon => addon.name).join(", ")}</small>}{item.note && <small>“{item.note}”</small>}</div><span className="sf-num">{money((item.basePriceCents + item.addons.reduce((sum, addon) => sum + addon.priceCents, 0)) * item.quantity)}</span></div>)}
    <div className="sf-extra"><span>Subtotal</span><span className="sf-num">{money(subtotalCents)}</span></div>
    {discountCents > 0 && <div className="sf-extra" data-good="true"><span>Desconto da promoção</span><span className="sf-num">− {money(discountCents)}</span></div>}
    {delivery && <div className="sf-extra"><span>Entrega{delivery.area ? `, ${delivery.area}` : delivery.pending ? " (depende do bairro)" : ""}</span><span className="sf-num">{delivery.feeCents ? money(delivery.feeCents) : "Grátis"}</span></div>}
    <div className="sf-total"><span>Total</span><span className="sf-num">{money(totalCents)}</span></div>
  </section>;
}
