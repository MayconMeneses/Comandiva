/** Modalidade da cozinha, definida no Master: comprovante, TV ou os dois. */
export const KITCHEN_MODES = ["PRINT", "TV", "BOTH"] as const;
export type KitchenMode = (typeof KITCHEN_MODES)[number];
export type KitchenTv = { allowed: boolean; mode: KitchenMode };
export const KITCHEN_MODE_LABEL: Record<KitchenMode, string> = { PRINT: "Só impressora", TV: "Só TV", BOTH: "Impressora e TV" };

/**
 * O comprovante sai no aceite, a não ser em "só TV" liberada. Sem informação (licença ainda carregando, Master
 * antigo), imprime: é melhor sobrar papel do que a cozinha não receber o pedido.
 */
export function printsReceiptOnAccept(kitchenTv: KitchenTv | undefined): boolean {
  return !(kitchenTv?.allowed && kitchenTv.mode === "TV");
}
