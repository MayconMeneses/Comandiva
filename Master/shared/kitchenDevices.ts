/** Aparelhos de TV da cozinha: código de vinculação e situação. Vale para o painel e para o servidor. */

/** Sem 0/O, 1/I/L e U: o código é lido na TV, de longe, e digitado por outra pessoa. */
export const PAIRING_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 8;
export const PAIRING_TTL_MS = 10 * 60 * 1000;

export const DEVICE_NAME_MAX = 60;
export const DEVICE_STATION_MAX = 60;
/** Sem dar sinal por este tempo, o aparelho aparece como inativo na lista. */
export const DEVICE_INACTIVE_MS = 24 * 60 * 60 * 1000;

/** Aceita o código como a pessoa digitar: minúsculas, espaço ou traço no meio. */
export function normalizePairingCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isPairingCode(value: string): boolean {
  return value.length === PAIRING_CODE_LENGTH && [...value].every(char => PAIRING_ALPHABET.includes(char));
}

export function formatPairingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export type KitchenDeviceSituation = "active" | "inactive" | "never" | "revoked";
export const DEVICE_SITUATION_LABEL: Record<KitchenDeviceSituation, string> = { active: "Ativo", inactive: "Sem sinal há mais de 24 h", never: "Ainda não conectou", revoked: "Revogado" };

export function deviceSituation(device: { revokedAt: number | null; lastSeenAt: number | null }, now: number): KitchenDeviceSituation {
  if (device.revokedAt) return "revoked";
  if (!device.lastSeenAt) return "never";
  return now - device.lastSeenAt > DEVICE_INACTIVE_MS ? "inactive" : "active";
}
