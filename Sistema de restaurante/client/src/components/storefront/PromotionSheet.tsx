import { type PromotionRecord, usePromotionPick } from "@/hooks/usePromotionPick";
import type { MenuCategory } from "@/lib/menuTypes";
import { money } from "@/lib/money";
import { useEffect, useState } from "react";
import Photo from "./Photo";
import ProductSheet from "./ProductSheet";
import Sheet from "./Sheet";

export const promotionPrices = (promotion: PromotionRecord) => {
  const normal = promotion.products.reduce((sum, product) => sum + product.priceCents, 0);
  return { normal, promo: promotion.promoPriceCents ?? normal };
};

/** O que vem no combo, antes de pôr no pedido. Item com escolha do cliente abre em seguida, um de cada vez. */
export default function PromotionSheet({ promotion, categories, onClose }: { promotion: PromotionRecord; categories: MenuCategory[]; onClose: () => void }) {
  const { openPromotion, choice, nextChoice } = usePromotionPick(categories, () => undefined);
  const [added, setAdded] = useState(false);
  const { normal, promo } = promotionPrices(promotion);
  useEffect(() => { if (added && !choice) onClose(); }, [added, choice, onClose]);
  if (added) return choice ? <ProductSheet key={choice.id} product={choice} onClose={nextChoice} /> : null;
  return <Sheet title={promotion.title} onClose={onClose} footer={<button type="button" className="sf-main" onClick={() => { openPromotion(promotion); setAdded(true); }}><span>Adicionar</span><span className="sf-num">{money(promo)}</span></button>}>
    {promotion.description && <p>{promotion.description}</p>}
    {promotion.validDays && <p>{promotion.validDays}</p>}
    {promotion.products.map(product => <div className="sf-line" key={product.id}><Photo src={product.imageUrl} /><h3>{product.name}</h3></div>)}
    {promo < normal && <div className="sf-extra"><span>Preço normal</span><s className="sf-num">{money(normal)}</s></div>}
  </Sheet>;
}
