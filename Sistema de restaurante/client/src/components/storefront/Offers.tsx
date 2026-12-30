import type { MenuEvent } from "@/hooks/useMenuNavigation";
import type { PromotionRecord } from "@/hooks/usePromotionPick";
import { money } from "@/lib/money";
import { trpc } from "@/lib/trpc";
import Photo from "./Photo";
import { promotionPrices } from "./PromotionSheet";

/** Promoções e eventos do dia, no mesmo cartão dos pratos. Some quando não há nenhum. */
export default function Offers({ onOpenPromotion, onOpenEvent }: { onOpenPromotion: (promotion: PromotionRecord) => void; onOpenEvent: (event: MenuEvent) => void }) {
  const promotions = (trpc.catalog.promotions.useQuery().data ?? []) as PromotionRecord[];
  const events = (trpc.catalog.events.useQuery().data ?? []) as MenuEvent[];
  if (!promotions.length && !events.length) return null;
  return <section><h2 className="sf-title">{promotions.length ? "Promoções" : "Eventos"}</h2><div className="sf-grid">
    {promotions.map(promotion => {
      const { normal, promo } = promotionPrices(promotion);
      return <article className="sf-item" key={promotion.id}><Photo src={promotion.products.find(product => product.imageUrl)?.imageUrl} className="sf-offer" />
        <div className="sf-item-text"><h3><button type="button" className="sf-open" onClick={() => onOpenPromotion(promotion)}>{promotion.title}</button></h3>{promotion.validDays && <small>{promotion.validDays}</small>}<span className="sf-price sf-num">{promo < normal && <s>{money(normal)}</s>}{money(promo)}</span></div></article>;
    })}
    {events.map(item => <article className="sf-item" key={`evento-${item.id}`}><Photo src={item.imageUrl} className="sf-offer" /><div className="sf-item-text"><h3><button type="button" className="sf-open" onClick={() => onOpenEvent(item)}>{item.title}</button></h3><small>{item.eventDate ?? "Evento"}</small></div></article>)}
  </div></section>;
}
