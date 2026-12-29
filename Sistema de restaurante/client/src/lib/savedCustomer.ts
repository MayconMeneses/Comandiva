const STORAGE_KEY = "comandiva-customer-v1";

export type SavedAddress = {
  postalCode: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  reference: string;
};
export type SavedCustomer = { phone: string; name: string; address: SavedAddress | null };

const ADDRESS_FIELDS = ["postalCode", "street", "number", "complement", "neighborhood", "city", "state", "reference"] as const;

function read(): SavedCustomer | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (typeof parsed?.phone !== "string" || typeof parsed.name !== "string") return null;
    const address = parsed.address;
    const validAddress = Boolean(address) && ADDRESS_FIELDS.every(field => typeof address[field] === "string");
    return { phone: parsed.phone, name: parsed.name, address: validAddress ? address : null };
  } catch {
    return null;
  }
}

/**
 * Nome e último endereço de quem já pediu NESTE navegador. Fica só no aparelho:
 * antes, o servidor devolvia esses dados a quem digitasse o telefone de outra
 * pessoa (decisão do dono em 2026-12-22, no lugar da de 2026-10-15).
 */
export function loadSavedCustomer(phone: string): SavedCustomer | null {
  const saved = read();
  return saved && saved.phone === phone ? saved : null;
}

/**
 * Guarda os dados do pedido confirmado. Retirada no balcão não apaga o endereço
 * já salvo, a não ser que a pessoa tenha dito que não é ela (`keepAddress: false`).
 */
export function saveCustomer(customer: { phone: string; name: string; address?: SavedAddress }, { keepAddress = true } = {}): void {
  try {
    const address = customer.address ?? (keepAddress ? loadSavedCustomer(customer.phone)?.address : null) ?? null;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ phone: customer.phone, name: customer.name, address }));
  } catch {
    // Navegador sem armazenamento: o cliente só digita de novo no próximo pedido.
  }
}

const CODES_KEY = "comandiva-order-codes-v1";
const MAX_CODES = 20;
type OrderCode = { phone: string; code: string };
// Cópia em memória: sem armazenamento no navegador, o pedido recém-feito ainda
// abre por completo (Pix incluído) enquanto a aba estiver aberta.
let sessionCodes: OrderCode[] = [];

function readCodes(): OrderCode[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CODES_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(entry => typeof entry?.phone === "string" && typeof entry.code === "string") : [];
  } catch {
    return [];
  }
}

/** Guarda o código do pedido feito neste aparelho — é ele que libera o detalhe no acompanhamento. */
export function saveOrderCode(phone: string, code: string): void {
  const next = [{ phone, code }, ...[...readCodes(), ...sessionCodes].filter(entry => entry.code !== code)]
    .filter((entry, index, all) => all.findIndex(other => other.code === entry.code) === index)
    .slice(0, MAX_CODES);
  sessionCodes = next;
  try {
    localStorage.setItem(CODES_KEY, JSON.stringify(next));
  } catch {
    // Navegador sem armazenamento: vale a cópia em memória.
  }
}

export function loadOrderCodes(phone: string): string[] {
  const codes = [...sessionCodes, ...readCodes()].filter(entry => entry.phone === phone).map(entry => entry.code);
  return [...new Set(codes)].slice(0, MAX_CODES);
}

/** Esquece nome, endereço e códigos de pedido guardados neste aparelho. */
export function forgetCustomer(): void {
  sessionCodes = [];
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(CODES_KEY);
}
