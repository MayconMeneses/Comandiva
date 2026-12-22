/** Modalidade da cozinha de um restaurante do Comandiva: comprovante, TV ou os dois. */
export const KITCHEN_MODES = ["PRINT", "TV", "BOTH"] as const;
export type KitchenMode = (typeof KITCHEN_MODES)[number];
export const KITCHEN_MODE_LABEL: Record<KitchenMode, string> = { PRINT: "Só impressora", TV: "Só TV", BOTH: "Impressora e TV" };

export const JUSTIFICATION_MIN = 10;
export const JUSTIFICATION_MAX = 500;

export type KitchenSettingsState = { tvAuthorized: boolean; isException: boolean; justification: string | null; mode: KitchenMode };
/** Restaurante sem linha gravada: nada autorizado, só impressora. */
export const DEFAULT_KITCHEN_SETTINGS: KitchenSettingsState = { tvAuthorized: false, isException: false, justification: null, mode: "PRINT" };

/**
 * O que vale agora: a TV exige assinatura em dia, autorização e plano elegível (ou exceção). Sem isso vale "só
 * impressora", mas a escolha gravada fica guardada e volta quando a liberação voltar.
 */
export function effectiveKitchenTv(input: { settings: KitchenSettingsState; planEligible: boolean; blocked: boolean }): { allowed: boolean; mode: KitchenMode } {
  const { settings, planEligible, blocked } = input;
  const allowed = !blocked && settings.tvAuthorized && (planEligible || settings.isException);
  return { allowed, mode: allowed ? settings.mode : "PRINT" };
}
