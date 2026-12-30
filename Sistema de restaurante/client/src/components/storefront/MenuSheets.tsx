import type { MenuSheet } from "@/hooks/useMenuNavigation";
import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";
import EventSheet from "./EventSheet";
import ProductSheet from "./ProductSheet";
import PromotionSheet from "./PromotionSheet";
import SearchSheet from "./SearchSheet";

/** Aviso de "no pedido" e as folhas iguais no cardápio do site e no da mesa. */
export default function MenuSheets({ sheet, categories, added, onPick, onClose }: { sheet: MenuSheet | null; categories: MenuCategory[]; added: string | null; onPick: (product: MenuProduct) => void; onClose: () => void }) {
  return <>
    <div role="status">{added && <p className="sf-toast">{added} no pedido</p>}</div>
    {sheet?.kind === "product" && <ProductSheet key={`${sheet.product.id}-${sheet.editing?.id ?? "novo"}`} product={sheet.product} editingItem={sheet.editing} onClose={onClose} />}
    {sheet?.kind === "search" && <SearchSheet categories={categories} onPick={onPick} onClose={onClose} />}
    {sheet?.kind === "promotion" && <PromotionSheet promotion={sheet.promotion} categories={categories} onClose={onClose} />}
    {sheet?.kind === "event" && <EventSheet event={sheet.event} onClose={onClose} />}
  </>;
}
