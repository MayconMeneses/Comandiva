import { type CartItem, useCart } from "@/contexts/CartContext";
import type { MenuSheet } from "@/hooks/useMenuNavigation";
import type { PromotionRecord } from "@/hooks/usePromotionPick";
import { flyToCart } from "@/lib/flyToCart";
import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";
import { useEffect, useState } from "react";

/** Colocar, mudar e contar produtos no pedido. Vale para o cardápio do site e o da mesa. */
export function useMenuOrdering(categories: MenuCategory[], openSheet: (sheet: MenuSheet) => void) {
  const { items, addItem } = useCart();
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    const onUpdate = (event: Event) => setAdded((event as CustomEvent<{ name: string }>).detail.name);
    window.addEventListener("mm:cart-updated", onUpdate);
    return () => window.removeEventListener("mm:cart-updated", onUpdate);
  }, []);
  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(null), 2600);
    return () => window.clearTimeout(timer);
  }, [added]);

  const products = categories.flatMap(category => category.products);
  const openProduct = (product: MenuProduct, editing?: CartItem) => openSheet({ kind: "product", product, editing });
  const add = (product: MenuProduct, image: Element | null) => {
    if (product.addonGroups.some(group => group.minSelections > 0)) { openProduct(product); return; }
    addItem({ productId: product.id, name: product.name, imageUrl: product.imageUrl, basePriceCents: product.priceCents, quantity: 1, addons: [] });
    flyToCart(image);
  };
  const edit = (item: CartItem) => {
    const product = products.find(candidate => candidate.id === item.productId);
    if (product) openProduct(product, item);
  };
  const openPromotion = (promotion: PromotionRecord) => {
    // Promoção de um prato só abre o próprio prato; combo mostra primeiro o que vem nele.
    const single = promotion.products.length === 1 ? products.find(product => product.id === promotion.products[0]!.id) : undefined;
    if (single) openProduct(single); else openSheet({ kind: "promotion", promotion });
  };
  const quantityOf = (productId: number) => items.filter(item => item.productId === productId).reduce((sum, item) => sum + item.quantity, 0);
  return { added, openProduct, add, edit, openPromotion, quantityOf };
}
