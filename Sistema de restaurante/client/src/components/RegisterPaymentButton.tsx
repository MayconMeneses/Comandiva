import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { Banknote } from "lucide-react";
import { toast } from "sonner";

/** Baixa manual de pagamento pendente/vencido recebido por fora (ver admin.registerPaymentReceived). */
export function RegisterPaymentButton({ orderId, byGateway, onDone }: { orderId: number; byGateway: boolean; onDone?: () => void }) {
  const utils = trpc.useUtils();
  const register = trpc.admin.registerPaymentReceived.useMutation({
    onSuccess: () => {
      void utils.admin.operationalSnapshot.invalidate();
      void utils.admin.orders.invalidate();
      toast.success("Pagamento registrado.");
      onDone?.();
    },
  });
  const confirm = () => {
    const warning = byGateway ? " Este pedido tem cobrança online: confira no painel do gateway que o cliente não vai pagar duas vezes." : "";
    if (window.confirm(`Confirma que o pagamento deste pedido foi recebido?${warning}`)) register.mutate({ orderId });
  };
  return <div>
    <Button type="button" variant="outline" size="sm" disabled={register.isPending} onClick={confirm} className="h-9 rounded-lg border-[#d8c7b0] bg-white text-xs"><Banknote className="mr-1.5 h-3.5 w-3.5" />{register.isPending ? "Registrando…" : "Registrar pagamento recebido"}</Button>
    {register.error ? <p role="alert" className="mt-2 text-xs text-red-700">{register.error.message}</p> : null}
  </div>;
}
