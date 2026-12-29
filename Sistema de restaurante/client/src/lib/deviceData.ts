import { DEFAULT_CART_STORAGE_KEY } from "./cartStorage";
import { PENDING_ORDER_CHANGE_EVENT } from "./pendingOrderQueue";
import { forgetCustomer } from "./savedCustomer";

// O que este site guarda sobre o cliente no aparelho. Login da equipe e
// identificação do aparelho da cozinha não são dados de quem pede: ficam.
const isCustomerKey = (key: string) => key === DEFAULT_CART_STORAGE_KEY || key.startsWith("mm-table-cart-") || key.startsWith("mm-pending-order:");

/** "Apagar meus dados deste aparelho": nome, endereço, códigos de pedido, sacolas e envios pendentes. */
export function eraseDeviceData(): boolean {
  try {
    forgetCustomer();
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    for (const key of keys) if (key && isCustomerKey(key)) localStorage.removeItem(key);
    window.dispatchEvent(new CustomEvent(PENDING_ORDER_CHANGE_EVENT));
    return true;
  } catch {
    return false;
  }
}
