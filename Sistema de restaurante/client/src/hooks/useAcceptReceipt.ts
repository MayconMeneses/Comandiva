import { trpc } from "@/lib/trpc";
import { printsReceiptOnAccept } from "@shared/kitchenTv";

/** Troca de modalidade no Master vale também com a tela aberta: relê a cada minuto. */
const REFETCH_MS = 60_000;

/**
 * Comprovante automático do aceite, igual em todas as telas que aceitam pedido. Chamar dentro do clique: a aba precisa
 * abrir ali (depois da resposta o navegador bloqueia) e só recebe o endereço quando o aceite dá certo.
 */
export function useAcceptReceipt() {
  const kitchenTv = trpc.admin.kitchenTv.useQuery(undefined, { staleTime: REFETCH_MS, refetchInterval: REFETCH_MS });
  const prints = printsReceiptOnAccept(kitchenTv.data);
  return (orderId: number, nextStatus: string) => {
    const tab = prints && nextStatus === "ACCEPTED" ? window.open("", "_blank") : null;
    return {
      onSuccess: () => { if (tab) tab.location.href = `/admin/comprovante/${orderId}?autoprint=1`; },
      onError: () => tab?.close(),
    };
  };
}
