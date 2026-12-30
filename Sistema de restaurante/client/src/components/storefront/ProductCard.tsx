import { money } from "@/lib/money";
import { startingPrice } from "@/lib/menuSearch";
import type { MenuProduct } from "@/lib/menuTypes";
import { Plus } from "lucide-react";
import Photo from "./Photo";

export default function ProductCard({ product, wide, inCart, onOpen, onAdd }: { product: MenuProduct; wide: boolean; inCart: number; onOpen: (product: MenuProduct) => void; onAdd: (product: MenuProduct, image: Element | null) => void }) {
  const price = startingPrice(product);
  return <article className={`sf-item ${wide ? "sf-wide" : ""}`}>
    <div className="sf-item-media"><Photo src={product.imageUrl} alt={product.name} />
      {product.available && <button type="button" className="sf-plus" aria-label={`Adicionar ${product.name}${inCart ? `, ${inCart} no pedido` : ""}`} onClick={event => onAdd(product, event.currentTarget.parentElement!.querySelector("img"))}>{inCart || <Plus />}</button>}
    </div>
    <div className="sf-item-text"><h3><button type="button" className="sf-open" onClick={() => onOpen(product)}>{product.name}</button></h3>
      <span className="sf-price sf-num">{product.available ? <>{price.isMinimum && <small>a partir de</small>}{money(price.cents)}</> : <small>Acabou por hoje</small>}</span></div>
  </article>;
}
