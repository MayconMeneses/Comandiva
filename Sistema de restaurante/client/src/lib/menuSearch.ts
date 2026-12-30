import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Busca por nome, ingrediente ou categoria, sem exigir acento. */
export function searchMenu(categories: MenuCategory[], term: string): MenuProduct[] {
  const wanted = plain(term);
  if (!wanted) return [];
  return categories.flatMap(category => category.products.filter(product => plain(`${product.name} ${product.description ?? ""} ${category.name}`).includes(wanted)));
}

/** Menor preço possível do produto: soma as opções obrigatórias mais baratas. */
export function startingPrice(product: MenuProduct) {
  const required = product.addonGroups.filter(group => group.minSelections > 0);
  const extra = required.reduce((sum, group) => sum + group.options.filter(option => option.available).map(option => option.priceCents).sort((a, b) => a - b).slice(0, group.minSelections).reduce((total, price) => total + price, 0), 0);
  return { cents: product.priceCents + extra, isMinimum: required.length > 0 };
}
