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

/** Guarda os dados do pedido confirmado. Retirada no balcão não apaga o endereço já salvo. */
export function saveCustomer(customer: { phone: string; name: string; address?: SavedAddress }): void {
  try {
    const address = customer.address ?? loadSavedCustomer(customer.phone)?.address ?? null;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ phone: customer.phone, name: customer.name, address }));
  } catch {
    // Navegador sem armazenamento: o cliente só digita de novo no próximo pedido.
  }
}
