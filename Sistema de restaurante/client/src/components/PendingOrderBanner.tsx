import { Button } from "@/components/ui/button";
import { DEFAULT_CART_STORAGE_KEY, removeSentFromCart } from "@/lib/cartStorage";
import { saveOrderCode } from "@/lib/savedCustomer";
import { isRetryingOffline, offlineResilienceMutationOptions } from "@/lib/offlineRetry";
import { clearPendingOrder, PENDING_ORDER_CHANGE_EVENT, readValidPendingOrders, type PendingQueueEntry } from "@/lib/pendingOrderQueue";
import { trpc } from "@/lib/trpc";
import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";

function contextOf(entry: PendingQueueEntry) {
  if (entry.type === "order.create") return { type: "order.create" as const, screen: entry.screen };
  if (entry.type === "table.addRound") return { type: "table.addRound" as const, token: entry.token };
  if (entry.type === "admin.addManualRound") return { type: "admin.addManualRound" as const, tableId: entry.tableId };
  if (entry.type === "admin.updateOrderStatus") return { type: "admin.updateOrderStatus" as const, orderId: entry.orderId };
  return { type: "admin.recordBillPayment" as const, tableSessionId: entry.tableSessionId };
}

// itemCount só faz sentido pras 3 entradas de pedido/rodada (tem itens de
// verdade) — atualização de status e pagamento são ações únicas, mensagem
// própria em vez de forçar "X itens" onde não se aplica.
function messageFor(entry: PendingQueueEntry) {
  if (entry.type === "admin.updateOrderStatus") return "Você tem uma atualização de status de pedido pendente de confirmação.";
  if (entry.type === "admin.recordBillPayment") return "Você tem um pagamento pendente de confirmação.";
  return `Você tem um pedido pendente de confirmação (${entry.itemCount} ${entry.itemCount === 1 ? "item" : "itens"}).`;
}

/**
 * Recuperação de um pedido/rodada que ficou pendente numa sessão de navegador
 * ANTERIOR (aba fechou/recarregou com a mutation ainda pausada/em voo — a
 * Fase 3 estrita já cobre o caso "mesma aba, mesma sessão JS" inline em cada
 * tela). Lê a fila só uma vez no mount, de propósito: este componente nunca
 * desmonta entre navegações (montado em App.tsx), então já checou e achou
 * vazio antes de qualquer pendência nascer NA MESMA sessão.
 */
export default function PendingOrderBanner() {
  const [entry, setEntry] = useState<PendingQueueEntry | null>(null);
  const utils = trpc.useUtils();
  const [, setLocation] = useLocation();
  // offline_resilience virou base pra todos os planos 2026-10-01 (ver
  // seed-plans.ts), mas a checagem fica — defende contra uma pendência salva
  // ANTES dessa mudança continuar aparecendo se o cache de licença local
  // ainda não resincronizou, e contra qualquer rebaixamento de plano futuro
  // que volte a gatear isso (ver client/src/lib/offlineRetry.ts).
  const settings = trpc.catalog.settings.useQuery();
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);

  useEffect(() => {
    if (!offlineResilienceEnabled) return;
    setEntry(readValidPendingOrders()[0] ?? null);
  }, [offlineResilienceEnabled]);

  // Só esconde, nunca acrescenta: a pendência apagada ou substituída em outra
  // tela ("Apagar meus dados deste aparelho", pedido enviado) sai da faixa.
  useEffect(() => {
    const drop = () => setEntry(current => current && readValidPendingOrders().some(saved => saved.createdAt === current.createdAt && saved.type === current.type) ? current : null);
    window.addEventListener(PENDING_ORDER_CHANGE_EVENT, drop);
    return () => window.removeEventListener(PENDING_ORDER_CHANGE_EVENT, drop);
  }, []);

  const discard = () => {
    if (!entry) return;
    clearPendingOrder(contextOf(entry));
    setEntry(null);
  };

  const createCardPayment = trpc.order.createCardPayment.useMutation();

  // A pendência só sai da faixa no sucesso, no conflito "já atualizado" ou em
  // "Descartar": num erro qualquer ela fica, pra pessoa tentar de novo.
  const createOrder = trpc.order.create.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onSuccess: (result, order) => {
      // Só o pedido do próprio cliente: o do balcão é de outra pessoa.
      const fromCheckout = entry?.type === "order.create" && entry.screen === "checkout";
      if (fromCheckout) saveOrderCode(order.customer.phone, result.publicCode);
      // Checkout e balcão usam a mesma sacola: o que foi enviado não fica pra ser pedido de novo.
      removeSentFromCart(DEFAULT_CART_STORAGE_KEY, order.items);
      discard();
      toast.success(`Pedido ${result.publicCode} confirmado.`);
      void utils.admin.orders.invalidate();
      void utils.admin.operationalSnapshot.invalidate();
      if (!fromCheckout) return;
      // Leva ao pagamento/acompanhamento, como o checkout faria.
      const tracking = () => { void utils.order.track.invalidate(); setLocation(`/acompanhar?telefone=${order.customer.phone}`); };
      if (order.paymentMethod !== "CARD_ONLINE") return tracking();
      createCardPayment.mutate({ publicCode: result.publicCode, customerPhone: order.customer.phone }, {
        onSuccess: payment => { window.location.href = payment.redirectUrl; },
        onError: tracking,
      });
    },
    onError: error => toast.error(error.message),
  });

  const addRound = trpc.table.addRound.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onSuccess: (_result, round) => {
      removeSentFromCart(`mm-table-cart-${round.token}`, round.items);
      discard();
      toast.success("Pedido enviado para a cozinha!");
      if (entry?.type === "table.addRound") void utils.table.resolve.invalidate({ token: entry.token });
    },
    onError: error => toast.error(error.message),
  });

  const addManualRound = trpc.admin.addManualRound.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onSuccess: (_result, round) => {
      removeSentFromCart(`mm-staff-table-round-${round.tableId}`, round.items);
      discard();
      toast.success("Rodada lançada na comanda.");
      void utils.admin.operationalSnapshot.invalidate();
      if (entry?.type === "admin.addManualRound") void utils.admin.sessionDetail.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  const updateOrderStatus = trpc.admin.updateOrderStatus.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onSuccess: () => {
      discard();
      toast.success("Status do pedido atualizado.");
      void utils.admin.operationalSnapshot.invalidate();
      void utils.admin.orders.invalidate();
      void utils.admin.dashboard.invalidate();
    },
    // CONFLICT aqui é esperado num caso: esta MESMA tentativa já tinha dado
    // certo antes da resposta se perder na queda — não é um erro de verdade,
    // só sincroniza a tela com o status real (texto neutro, ver
    // server/routers/admin/orders.ts).
    onError: error => {
      if (error.data?.code === "CONFLICT") discard();
      toast.error(error.data?.code === "CONFLICT" ? "Esse pedido já foi atualizado — a tela foi atualizada com o status mais recente." : error.message);
    },
  });

  const recordBillPayment = trpc.admin.recordBillPayment.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onSuccess: () => {
      discard();
      toast.success("Pagamento registrado.");
      void utils.admin.operationalSnapshot.invalidate();
      if (entry?.type === "admin.recordBillPayment") void utils.admin.sessionDetail.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  if (!entry) return null;
  const mutation = entry.type === "order.create" ? createOrder
    : entry.type === "table.addRound" ? addRound
    : entry.type === "admin.addManualRound" ? addManualRound
    : entry.type === "admin.updateOrderStatus" ? updateOrderStatus
    : recordBillPayment;
  const retrying = isRetryingOffline(mutation);

  return (
    <div className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b-2 border-amber-500 bg-amber-950 px-4 py-2.5 text-amber-50">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>{messageFor(entry)}</span>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={mutation.isPending}
          // O payload já traz o MESMO operationId da tentativa original —
          // nenhum código aqui gera um id novo, preservando o dedupe do
          // servidor mesmo se o pedido original já tiver sido aceito.
          onClick={() => mutation.mutate(entry.payload as never)}
          className="h-8 bg-amber-100 text-xs text-amber-950 hover:bg-amber-200"
        >
          {retrying ? "Tentando…" : "Tentar enviar agora"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={mutation.isPending}
          onClick={discard}
          className="h-8 border-amber-400 bg-transparent text-xs text-amber-50 hover:bg-amber-900"
        >
          Descartar
        </Button>
      </div>
    </div>
  );
}
