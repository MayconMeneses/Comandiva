import { useCart } from "@/contexts/CartContext";
import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";
import { useState } from "react";

type PromotionAddonGroup = { id: number; minSelections: number; promotionDefault: { mode: "ADMIN_DEFAULT" | "CUSTOMER_CHOICE"; defaultOptionId: number | null } | null };
type PromotionProduct = { id: number; name: string; imageUrl: string | null; priceCents: number; addonGroups: PromotionAddonGroup[] };
export type PromotionRecord = { id: number; title: string; description: string | null; promoPriceCents: number | null; validDays: string | null; products: PromotionProduct[] };

/** O que acontece ao tocar numa promoção: abre o produto ou põe o combo na sacola. */
export function usePromotionPick(categories: MenuCategory[], onSelectProduct: (product: MenuProduct) => void) {
  const { addItem } = useCart();
  // Itens do combo cujo adicional obrigatório o admin marcou como "cliente
  // escolhe" — processados um de cada vez pelo ProductDialog normal, em vez
  // de forçar uma opção qualquer por eles.
  const [choiceQueue, setChoiceQueue] = useState<MenuProduct[]>([]);
  const allProducts = categories.flatMap(category => category.products);
  const openPromotion = (promotion: PromotionRecord) => {
    if (promotion.products.length === 1) {
      // Produto único: abre a personalização normal (com adicionais), usando
      // o produto completo do cardápio público (a lista da promoção só traz
      // id/nome/imagem/preço, o suficiente pra exibição, não pra montar o item).
      const fullProduct = allProducts.find(product => product.id === promotion.products[0]!.id);
      if (fullProduct) { onSelectProduct(fullProduct); return; }
    }
    // Combo com vários produtos: em geral adiciona tudo direto na sacola (o
    // aviso de "item adicionado" já existente na Home cuida do feedback pro
    // cliente). Mas se algum item tiver adicional obrigatório (ex.: tamanho,
    // ponto da carne), a resolução configurada pelo admin decide o que fazer:
    // ADMIN_DEFAULT usa a opção fixa escolhida; CUSTOMER_CHOICE (ou nenhuma
    // configuração) obriga abrir a personalização normal pra esse item, em
    // vez de forçar uma opção qualquer sem o cliente perceber.
    const needsChoice: MenuProduct[] = [];
    promotion.products.forEach(promoProduct => {
      const fullProduct = allProducts.find(candidate => candidate.id === promoProduct.id);
      const requiredGroups = (fullProduct?.addonGroups ?? []).filter(group => group.minSelections > 0);
      const unresolved = requiredGroups.some(group => {
        const config = promoProduct.addonGroups.find(promoGroup => promoGroup.id === group.id)?.promotionDefault;
        return !config || config.mode !== "ADMIN_DEFAULT" || !config.defaultOptionId;
      });
      if (unresolved) {
        if (fullProduct) needsChoice.push(fullProduct);
        return;
      }
      const addons = requiredGroups.flatMap(group => {
        const config = promoProduct.addonGroups.find(promoGroup => promoGroup.id === group.id)?.promotionDefault;
        const option = group.options.find(candidate => candidate.id === config?.defaultOptionId);
        return option ? [{ id: option.id, groupId: group.id, groupName: group.name, name: option.name, priceCents: option.priceCents }] : [];
      });
      addItem({ productId: promoProduct.id, name: promoProduct.name, imageUrl: promoProduct.imageUrl, basePriceCents: promoProduct.priceCents, quantity: 1, addons });
    });
    if (needsChoice.length) setChoiceQueue(needsChoice);
  };
  return { openPromotion, choice: choiceQueue[0] ?? null, nextChoice: () => setChoiceQueue(current => current.slice(1)) };
}
