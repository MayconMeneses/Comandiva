import type { MenuEvent } from "@/hooks/useMenuNavigation";
import type { PromotionRecord } from "@/hooks/usePromotionPick";
import { usePromotionPick } from "@/hooks/usePromotionPick";
import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";
import { money } from "@/lib/money";
import { trpc } from "@/lib/trpc";
import Photo from "./Photo";
import ProductSheet from "./ProductSheet";

/** Promoções e eventos do dia, no mesmo cartão dos pratos. Some quando não há nenhum. */
export default function Offers({ categories, onOpenProduct, onOpenEvent }: { categories: MenuCategory[]; onOpenProduct: (product: MenuProduct) => void; onOpenEvent: (event: MenuEvent) => void }) {
  const promotions = (trpc.catalog.promotions.useQuery().data ?? []) as PromotionRecord[];
  const events = (trpc.catalog.events.useQuery().data ?? []) as MenuEvent[];
  const { openPromotion, choice, nextChoice } = usePromotionPick(categories, onOpenProduct);
  if (!promotions.length && !events.length) return null;
  return <section><h2 className="sf-title">{promotions.length ? "Promoções" : "Eventos"}</h2><div className="sf-grid">
    {promotions.map(promotion => {
      const normal = promotion.products.reduce((sum, product) => sum + product.priceCents, 0);
      const promo = promotion.promoPriceCents ?? normal;
      return <article className="sf-item" key={promotion.id}><Photo src={promotion.products.find(product => product.imageUrl)?.imageUrl} className="sf-offer" />
        <div className="sf-item-text"><h3><button type="button" className="sf-open" onClick={() => openPromotion(promotion)}>{promotion.title}</button></h3>{promotion.validDays && <small>{promotion.validDays}</small>}<span className="sf-price sf-num">{promo < normal && <s>{money(normal)}</s>}{money(promo)}</span></div></article>;
    })}
    {events.map(item => <article className="sf-item" key={`evento-${item.id}`}><Photo src={item.imageUrl} className="sf-offer" /><div className="sf-item-text"><h3><button type="button" className="sf-open" onClick={() => onOpenEvent(item)}>{item.title}</button></h3><small>{item.eventDate ?? "Evento"}</small></div></article>)}
  </div>
    {choice && <ProductSheet key={choice.id} product={choice} onClose={nextChoice} />}
  </section>;
}
