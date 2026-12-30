import { useSyncExternalStore } from "react";

export type MenuTheme = "dark" | "light";
const KEY = "menu-theme";
const listeners = new Set<() => void>();

const read = (): MenuTheme => {
  try { return window.localStorage.getItem(KEY) === "light" ? "light" : "dark"; } catch { return current; }
};
let current: MenuTheme = "dark";

/** Claro ou escuro do cardápio do cliente. Escuro é o padrão da casa; a escolha fica no aparelho. */
export function useMenuTheme() {
  const theme = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, read);
  const setTheme = (next: MenuTheme) => {
    current = next;
    try { window.localStorage.setItem(KEY, next); } catch { /* aparelho sem armazenamento: vale só nesta visita */ }
    listeners.forEach(listener => listener());
  };
  return { theme, setTheme };
}
