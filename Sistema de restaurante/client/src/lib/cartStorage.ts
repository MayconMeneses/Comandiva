export const DEFAULT_CART_STORAGE_KEY = "comandiva-cart-v1";

/** Lê o carrinho salvo no navegador; qualquer coisa inválida vira carrinho vazio. */
export function loadStoredCart<T>(storageKey: string): T[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function saveStoredCart(storageKey: string, items: unknown[]): void {
  localStorage.setItem(storageKey, JSON.stringify(items));
}

export type SentItem = { productId: number; quantity: number; addonOptionIds?: number[]; note?: string };
export const CART_SENT_EVENT = "mm-cart-sent";

/** Tira da sacola o que já foi enviado; o que foi acrescentado depois continua. */
export function removeSentItems<T extends { productId: number; quantity: number; note?: string; addons: Array<{ id: number }> }>(items: T[], sent: SentItem[]): T[] {
  const keyOf = (productId: number, addonIds: number[], note?: string) => `${productId}:${[...addonIds].sort((a, b) => a - b).join(",")}:${note ?? ""}`;
  const pending = new Map<string, number>();
  for (const item of sent) {
    const key = keyOf(item.productId, item.addonOptionIds ?? [], item.note);
    pending.set(key, (pending.get(key) ?? 0) + item.quantity);
  }
  return items.flatMap(item => {
    const key = keyOf(item.productId, item.addons.map(addon => addon.id), item.note);
    const taken = Math.min(item.quantity, pending.get(key) ?? 0);
    if (!taken) return [item];
    pending.set(key, pending.get(key)! - taken);
    return item.quantity > taken ? [{ ...item, quantity: item.quantity - taken }] : [];
  });
}

/** Limpa a sacola salva e avisa a que estiver aberta na tela (CartContext). */
export function removeSentFromCart(storageKey: string, sent: SentItem[]): void {
  try {
    saveStoredCart(storageKey, removeSentItems(loadStoredCart<Parameters<typeof removeSentItems>[0][number]>(storageKey), sent));
  } catch {
    // Sem armazenamento: só a sacola em memória é atualizada, pelo evento.
  }
  window.dispatchEvent(new CustomEvent(CART_SENT_EVENT, { detail: { storageKey, sent } }));
}
