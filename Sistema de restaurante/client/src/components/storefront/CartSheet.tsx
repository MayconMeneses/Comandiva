import { type CartItem, useCart } from "@/contexts/CartContext";
import { money } from "@/lib/money";
import { useLocation } from "wouter";
import CartLines from "./CartLines";
import Sheet from "./Sheet";

export default function CartSheet({ onClose, deliveryFeeCents, minimumOrderCents, onEdit }: { onClose: () => void; deliveryFeeCents: number; minimumOrderCents: number; onEdit: (item: CartItem) => void }) {
  const [, setLocation] = useLocation();
  const { items, subtotalCents } = useCart();
  const lacking = minimumOrderCents - subtotalCents;
  return <Sheet title="Seu pedido" onClose={onClose} footer={<button type="button" className="sf-main" style={{ justifyContent: "center" }} onClick={() => (items.length ? setLocation("/checkout") : onClose())}>{items.length ? "Continuar" : "Voltar ao cardápio"}</button>}>
    <CartLines onEdit={onEdit} totalNote={deliveryFeeCents ? `mais ${money(deliveryFeeCents)} se for entrega` : "sem a entrega"} />
    {items.length > 0 && lacking > 0 && <p>O pedido mínimo é {money(minimumOrderCents)}. Faltam {money(lacking)}.</p>}
  </Sheet>;
}
