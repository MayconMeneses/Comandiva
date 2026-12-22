type OrderItemLine = { id: number; productName: string; quantity: number; addons?: Array<{ id: number; addonOptionName: string }> };

/** Itens do pedido com os complementos escolhidos (ponto da carne, extras) — quem prepara precisa ver os dois juntos. */
export function OrderItemLines({ items, size = "sm" }: { items: OrderItemLine[]; size?: "sm" | "md" }) {
  return <ul className={size === "md" ? "space-y-1.5 text-base leading-6 text-[#3a2e24]" : "space-y-1 text-xs leading-5 text-[#695b50]"}>{items.map(item => <li key={item.id}>
    <strong>{item.quantity}×</strong> {item.productName}
    {item.addons?.map(addon => <p key={addon.id} className="pl-5 font-semibold text-[#9f3d26]">+ {addon.addonOptionName}</p>)}
  </li>)}</ul>;
}
