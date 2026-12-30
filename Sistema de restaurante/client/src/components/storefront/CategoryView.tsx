import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { categoryPhoto } from "./CategoryGrid";
import Photo from "./Photo";
import ProductCard from "./ProductCard";

/** Uma categoria por vez, com as outras num trilho fixo de fotos no topo. */
export default function CategoryView({ categories, categoryId, quantityOf, onOpenCategory, onOpenProduct, onAdd }: { categories: MenuCategory[]; categoryId: number; quantityOf: (productId: number) => number; onOpenCategory: (id: number) => void; onOpenProduct: (product: MenuProduct) => void; onAdd: (product: MenuProduct, image: Element | null) => void }) {
  const rail = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const index = categories.findIndex(category => category.id === categoryId);
  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
    const current = rail.current?.querySelector<HTMLElement>("[aria-current=true]");
    if (current && rail.current) rail.current.scrollLeft = current.offsetLeft - rail.current.clientWidth / 2 + current.offsetWidth / 2;
  }, [categoryId]);
  const category = categories[index];
  if (!category) return null;
  const next = categories[index + 1];
  return <>
    <nav className="sf-rail" aria-label="Categorias" ref={rail}>{categories.map(item => <button type="button" key={item.id} aria-current={item.id === categoryId} onClick={() => onOpenCategory(item.id)}><Photo src={categoryPhoto(item)} />{item.name}</button>)}</nav>
    <section><h2 className="sf-title" tabIndex={-1} ref={title}>{category.name}</h2>
      <div className="sf-grid">{category.products.map((product, position) => <ProductCard key={product.id} product={product} wide={category.products.length % 2 === 1 && position === 0} inCart={quantityOf(product.id)} onOpen={onOpenProduct} onAdd={onAdd} />)}</div>
      {!category.products.length && <p className="sf-empty">Nada disponível aqui agora.</p>}
      {next && <button type="button" className="sf-next" onClick={() => onOpenCategory(next.id)}><Photo src={categoryPhoto(next)} /><span>Ver {next.name}</span><ChevronRight /></button>}
    </section>
  </>;
}
