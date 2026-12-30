import { defaultCategoryIcon } from "@/lib/categoryIcons";
import type { MenuCategory } from "@/lib/menuTypes";
import Photo from "./Photo";

/** Foto da categoria: a cadastrada, senão a do primeiro prato com foto, senão o ícone padrão. */
export const categoryPhoto = (category: MenuCategory) => category.imageUrl || category.products.find(product => product.imageUrl)?.imageUrl || defaultCategoryIcon(category.name);

export default function CategoryGrid({ categories, onOpen }: { categories: MenuCategory[]; onOpen: (id: number) => void }) {
  return <section id="cardapio"><h2 className="sf-title">O que você quer hoje?</h2><div className="sf-grid">
    {categories.map(category => <button type="button" className="sf-cat" key={category.id} onClick={() => onOpen(category.id)}><Photo src={categoryPhoto(category)} /><span>{category.name}</span></button>)}
  </div></section>;
}
