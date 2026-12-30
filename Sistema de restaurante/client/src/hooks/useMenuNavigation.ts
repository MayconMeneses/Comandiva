import type { CartItem } from "@/contexts/CartContext";
import type { PromotionRecord } from "@/hooks/usePromotionPick";
import type { MenuProduct } from "@/lib/menuTypes";
import { useCallback, useEffect, useState } from "react";

export type MenuEvent = { id: number; title: string; description: string | null; imageUrl: string | null; eventDate: string | null };
export type MenuSheet = { kind: "product"; product: MenuProduct; editing?: CartItem } | { kind: "event"; event: MenuEvent } | { kind: "promotion"; promotion: PromotionRecord } | { kind: "cart" } | { kind: "search" } | { kind: "help" } | { kind: "bill" };
type MenuHistory = { menuCategory?: number; menuSheet?: MenuSheet["kind"] };

const stateOf = (): MenuHistory => (window.history.state as MenuHistory | null) ?? {};

/**
 * Onde o cliente está no cardápio: início, uma categoria, ou uma folha aberta por cima. Cada passo entra no histórico
 * para o botão "voltar" do celular fechar a folha ou voltar ao início, em vez de sair da loja.
 */
export function useMenuNavigation() {
  const [categoryId, setCategoryId] = useState<number | null>(() => stateOf().menuCategory ?? null);
  // Voltando do checkout, o pedido reaparece aberto, como o cliente deixou.
  const [sheet, setSheet] = useState<MenuSheet | null>(() => (stateOf().menuSheet === "cart" ? { kind: "cart" } : null));

  useEffect(() => {
    const onPop = () => { setSheet(null); setCategoryId(stateOf().menuCategory ?? null); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openCategory = useCallback((id: number) => {
    // Trocar de categoria não empilha: "voltar" leva sempre ao início.
    const next: MenuHistory = { menuCategory: id };
    if (stateOf().menuCategory != null) window.history.replaceState(next, ""); else window.history.pushState(next, "");
    setSheet(null);
    setCategoryId(id);
  }, []);
  const goHome = useCallback(() => {
    if (stateOf().menuCategory != null) window.history.back(); else window.scrollTo({ top: 0 });
  }, []);
  const openSheet = useCallback((next: MenuSheet) => {
    const current = stateOf();
    const state: MenuHistory = { menuCategory: current.menuCategory, menuSheet: next.kind };
    if (current.menuSheet) window.history.replaceState(state, ""); else window.history.pushState(state, "");
    setSheet(next);
  }, []);
  const closeSheet = useCallback(() => {
    setSheet(null);
    if (stateOf().menuSheet) window.history.back();
  }, []);

  return { categoryId, sheet, openCategory, goHome, openSheet, closeSheet };
}
