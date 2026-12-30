import { tablesAwaitingBill } from "@/lib/billRequests";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CartProvider, useCart } from "@/contexts/CartContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import ProductDialog from "@/components/ProductDialog";
import ProductSearch from "@/components/ProductSearch";
import { getFeatureLockedInfo, UpgradeNudgeModal } from "@/components/admin/LockedFeature";
import { OfflineSnapshotBanner } from "@/components/OfflineSnapshotBanner";
import { OfflineRetryNotice } from "@/components/OfflineRetryNotice";
import { MutationErrorNotice } from "@/components/MutationErrorNotice";
import { PendingRoundCard } from "@/components/PendingRoundCard";
import { useOperationalSnapshot } from "@/hooks/useOperationalSnapshot";
import { usePendingDisplaySnapshot } from "@/hooks/usePendingCounterOrder";
import { useStaleRetryWarning } from "@/hooks/useStaleRetryWarning";
import { isRetryingOffline, offlineResilienceMutationOptions } from "@/lib/offlineRetry";
import { clearPendingOrder, PENDING_ORDER_SCHEMA_VERSION, PENDING_ORDER_WINDOW_MS, persistPendingOrder, persistPendingOrderDisplay, resumeOrCreateOperationId, type PendingRoundDisplaySnapshot } from "@/lib/pendingOrderQueue";
import { generateClientId } from "@/lib/randomId";
import { trpc } from "@/lib/trpc";
import { AlertTriangle, BellRing, CalendarClock, CheckCheck, ChevronDown, Loader2, Minus, Plus, ReceiptText, ShoppingBag, Trash2, UtensilsCrossed, XCircle } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { MenuProduct } from "@/lib/menuTypes";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
// Verde/vermelho fortes de propósito (livre vs. ocupada) — pra dar pra
// reconhecer o status da mesa num relance, mesmo de longe no salão; as
// outras cores continuam sutis, só pra sinalizar exceção (pagamento
// pendente, reserva chegando, mesa inativa), não pra competir visualmente.
const STATUS_TONE: Record<string, string> = {
  FREE: "border-emerald-500 bg-emerald-200",
  OCCUPIED: "border-red-500 bg-red-200",
  AWAITING_PAYMENT: "border-rose-300 bg-rose-50",
  RESERVED: "border-sky-300 bg-sky-50",
  INACTIVE: "border-stone-300 bg-stone-100 opacity-60",
};
const STATUS_LABEL: Record<string, string> = { FREE: "Livre", OCCUPIED: "Ocupada", AWAITING_PAYMENT: "Aguardando pagamento", RESERVED: "Reservada", INACTIVE: "Inativa" };
const ORDER_STATUS_LABEL: Record<string, string> = { PENDING: "Aguardando aceite", ACCEPTED: "Aceito", PREPARING: "Em preparo", READY_FOR_PICKUP: "Pronto para servir", COMPLETED: "Servido", CANCELLED: "Cancelado" };
const ORIGIN_LABEL: Record<string, string> = { GARCOM: "Lançado pela equipe", QR_CODE: "Pedido pelo QR Code", SITE: "Site", BALCAO: "Balcão" };
const LATE_THRESHOLD_MS = 30 * 60 * 1000;

function elapsedLabel(sinceMs: number, nowMs: number) {
  const minutes = Math.max(0, Math.round((nowMs - sinceMs) / 60000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h${String(minutes % 60).padStart(2, "0")}` : `${minutes}min`;
}

function ServiceRequestsPanel({ onOpenSession }: { onOpenSession: (session: { id: number; label: string }) => void }) {
  const utils = trpc.useUtils();
  // Mesma consulta que TableMapManager/RestaurantOrders.tsx pedem (mesmo
  // input `undefined`, mesmo refetchInterval) — o React Query compartilha a
  // rede entre os três em vez de disparar 3 pollings de 10s concorrentes.
  const snapshot = useOperationalSnapshot({ enabled: true });
  const requests = snapshot.data?.pendingServiceRequests;
  // Sobrescrita incondicional (resolveServiceRequest, server/db/
  // tableServiceRequests.ts) — seguro repetir, só retry automático, sem fila
  // de recuperação (não há "chamado perdido" se a aba fechar no meio de uma
  // queda: reabrir a tela já mostra se ainda está pendente ou não). Fase C do
  // offline-first.
  const settings = trpc.catalog.settings.useQuery();
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);
  const resolve = trpc.admin.resolveServiceRequest.useMutation({ ...offlineResilienceMutationOptions(offlineResilienceEnabled), onSuccess: () => void utils.admin.operationalSnapshot.invalidate(), onError: error => toast.error(error.message) });
  if (snapshot.error && !snapshot.data) return <section className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">Não foi possível carregar os chamados de garçom agora. {snapshot.error.message}</section>;
  // "Pedir a conta" não cria um chamado: marca a comanda como AWAITING_PAYMENT. Aparece aqui,
  // no topo, pra equipe ver mesmo com o setor da mesa recolhido no mapa.
  const billTables = tablesAwaitingBill(snapshot.data?.tables);
  if (!requests?.length && !billTables.length) return null;
  return <div className="space-y-3">
  {billTables.length > 0 && <section className="rounded-2xl border border-rose-300 bg-rose-50 p-4">
    <h3 className="flex items-center gap-2 text-sm font-bold text-rose-900"><ReceiptText className="h-4 w-4" />Contas solicitadas ({billTables.length})</h3>
    <div className="mt-3 space-y-2">{billTables.map(row => <div key={row.table.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/70 p-2.5"><span className="text-sm font-medium">{row.table.label} · {money(row.totalCents)}</span><Button size="sm" onClick={() => row.session && onOpenSession({ id: row.session.id, label: row.table.label })} className="h-8 rounded-lg bg-rose-800 text-xs hover:bg-rose-900"><ReceiptText className="mr-1.5 h-3.5 w-3.5" />Fechar conta</Button></div>)}</div>
  </section>}
  {requests?.length ? <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
    <h3 className="flex items-center gap-2 text-sm font-bold text-amber-900"><BellRing className="h-4 w-4" />Chamados de garçom ({requests.length})</h3>
    <div className="mt-3 space-y-2">{requests.map(request => <div key={request.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/70 p-2.5"><span className="text-sm font-medium">{request.tableLabel}</span><Button size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: request.id, status: "DONE" })} className="h-8 rounded-lg bg-amber-800 text-xs hover:bg-amber-900"><CheckCheck className="mr-1.5 h-3.5 w-3.5" />Atendido</Button></div>)}</div>
  </section> : null}
  </div>;
}

function AddRoundForm({ tableId, sessionId, tableLabel, onDone }: { tableId: number; sessionId: number; tableLabel: string; onDone: () => void }) {
  const utils = trpc.useUtils();
  const { items, subtotalCents, updateQuantity, removeItem, clearCart } = useCart();
  const [selectedProduct, setSelectedProduct] = useState<MenuProduct | null>(null);
  const [lockInfo, setLockInfo] = useState<ReturnType<typeof getFeatureLockedInfo>>(null);
  // Dedupe com a mesma query já feita em RestaurantOrders.tsx/NewCounterOrder.tsx
  // (telas que costumam montar este formulário) — React Query compartilha o
  // cache, sem requisição extra.
  const settings = trpc.catalog.settings.useQuery();
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);
  // Semente reusa uma pendência salva (F5 com rodada pausada) em vez de
  // sempre gerar um id novo — ver client/src/lib/pendingOrderQueue.ts. Chave
  // por `tableId` (contexto autenticado), não `token` (isso é do QR Code
  // público, server/routers/table.ts).
  const operationIdRef = useRef(offlineResilienceEnabled ? resumeOrCreateOperationId({ type: "admin.addManualRound", tableId }) : generateClientId());
  // Teto de tempo pro retry em memória — ver client/src/hooks/useStaleRetryWarning.ts.
  const startedAtRef = useRef<number | null>(null);
  const addRound = trpc.admin.addManualRound.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onMutate: variables => {
      if (!offlineResilienceEnabled) return;
      const now = Date.now();
      startedAtRef.current = now;
      // Grava o snapshot de EXIBIÇÃO antes do payload de reenvio — mesma
      // ordem de NewCounterOrder.tsx/TableSession.tsx: o evento de
      // reatividade dispara dentro de persistPendingOrder (abaixo).
      persistPendingOrderDisplay<PendingRoundDisplaySnapshot>({ type: "admin.addManualRound", tableId }, {
        tableLabel,
        totalCents: subtotalCents,
        items: items.map(item => ({ name: item.name, quantity: item.quantity })),
      });
      persistPendingOrder({ type: "admin.addManualRound", tableId, payload: variables, createdAt: now, itemCount: items.length, schemaVersion: PENDING_ORDER_SCHEMA_VERSION });
    },
    onSettled: () => {
      startedAtRef.current = null;
      if (offlineResilienceEnabled) clearPendingOrder({ type: "admin.addManualRound", tableId });
    },
    onSuccess: () => {
      operationIdRef.current = generateClientId();
      clearCart();
      void utils.admin.operationalSnapshot.invalidate();
      void utils.admin.sessionDetail.invalidate({ sessionId });
      toast.success(startedAtRef.current !== null && Date.now() - startedAtRef.current > PENDING_ORDER_WINDOW_MS ? "Rodada lançada após uma queda de conexão longa — confira a comanda, o valor pode ter mudado." : "Rodada lançada na comanda.");
      onDone();
    },
    onError: error => {
      const locked = getFeatureLockedInfo(error);
      if (locked) { setLockInfo(locked); return; }
      toast.error(error.message);
    },
  });
  const addRoundStale = useStaleRetryWarning(isRetryingOffline(addRound), startedAtRef.current);
  return <div className="space-y-3 rounded-xl border border-[#e4d8c8] bg-white p-3">
    <UpgradeNudgeModal open={Boolean(lockInfo)} onOpenChange={open => { if (!open) setLockInfo(null); }} info={lockInfo} />
    <ProductSearch onSelect={setSelectedProduct} />
    {items.length > 0 && <div className="space-y-2 border-t border-[#f1e9dc] pt-2">{items.map(item => { const unit = item.basePriceCents + item.addons.reduce((sum, addon) => sum + addon.priceCents, 0); return <div key={item.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm">{item.name}</span><button type="button" onClick={() => updateQuantity(item.id, item.quantity - 1)} className="rounded-md border p-1 hover:bg-[#f3ece1]"><Minus className="h-3 w-3" /></button><span className="w-5 text-center text-sm">{item.quantity}</span><button type="button" onClick={() => updateQuantity(item.id, item.quantity + 1)} className="rounded-md border p-1 hover:bg-[#f3ece1]"><Plus className="h-3 w-3" /></button><span className="w-16 shrink-0 text-right text-sm font-semibold">{money(unit * item.quantity)}</span><button type="button" onClick={() => removeItem(item.id)} className="text-red-600"><Trash2 className="h-3.5 w-3.5" /></button></div>; })}<div className="flex items-center justify-between pt-1"><span className="text-sm font-bold">Subtotal: {money(subtotalCents)}</span><Button size="sm" disabled={addRound.isPending} onClick={() => addRound.mutate({ tableId, items: items.map(item => ({ productId: item.productId, quantity: item.quantity, addonOptionIds: item.addons.map(addon => addon.id), note: item.note })), operationId: operationIdRef.current })} className="h-9 rounded-lg bg-primary text-xs hover:bg-primary-hover">{isRetryingOffline(addRound) ? "Tentando de novo…" : addRound.isPending ? "Lançando…" : "Lançar rodada"}</Button></div>{isRetryingOffline(addRound) ? <OfflineRetryNotice stale={addRoundStale} /> : <MutationErrorNotice error={addRound.error} className="text-xs text-red-700" />}</div>}
    <ProductDialog product={selectedProduct} open={Boolean(selectedProduct)} onOpenChange={value => { if (!value) setSelectedProduct(null); }} />
  </div>;
}

const BILL_METHODS = [["PIX", "Pix"], ["CASH", "Dinheiro"], ["CARD_ON_DELIVERY", "Cartão"], ["CARD_ONLINE", "Online"]] as const;
const BILL_METHOD_LABEL: Record<string, string> = Object.fromEntries(BILL_METHODS);
const amountInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

function RecordPaymentForm({ sessionId, balanceDueCents }: { sessionId: number; balanceDueCents: number }) {
  const utils = trpc.useUtils();
  const [method, setMethod] = useState<"PIX" | "CASH" | "CARD_ON_DELIVERY" | "CARD_ONLINE">("PIX");
  const [amount, setAmount] = useState(() => amountInput(balanceDueCents));
  const [payerLabel, setPayerLabel] = useState("");
  // Dedupe com a mesma consulta já feita em AddRoundForm/NewCounterOrder.tsx
  // — React Query compartilha o cache, sem requisição extra.
  const settings = trpc.catalog.settings.useQuery();
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);
  // É dinheiro — mesmo tratamento completo de AddRoundForm (dedupe por
  // clientOperationId no servidor, fila de recuperação se a aba fechar no
  // meio de uma queda), não só retry em memória. Fase C do offline-first, ver
  const operationIdRef = useRef(offlineResilienceEnabled ? resumeOrCreateOperationId({ type: "admin.recordBillPayment", tableSessionId: sessionId }) : generateClientId());
  const startedAtRef = useRef<number | null>(null);
  const record = trpc.admin.recordBillPayment.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onMutate: variables => {
      if (!offlineResilienceEnabled) return;
      const now = Date.now();
      startedAtRef.current = now;
      persistPendingOrder({ type: "admin.recordBillPayment", tableSessionId: sessionId, payload: variables, createdAt: now, itemCount: 1, schemaVersion: PENDING_ORDER_SCHEMA_VERSION });
    },
    onSettled: () => {
      startedAtRef.current = null;
      if (offlineResilienceEnabled) clearPendingOrder({ type: "admin.recordBillPayment", tableSessionId: sessionId });
    },
    onSuccess: (_result, variables) => {
      operationIdRef.current = generateClientId();
      void utils.admin.operationalSnapshot.invalidate();
      void utils.admin.sessionDetail.invalidate({ sessionId });
      toast.success("Pagamento registrado.");
      setAmount(amountInput(Math.max(0, balanceDueCents - variables.amountCents)));
      setPayerLabel("");
    },
    onError: error => toast.error(error.message),
  });
  const recordStale = useStaleRetryWarning(isRetryingOffline(record), startedAtRef.current);
  const amountCents = Math.round(Number(amount.replace(",", ".")) * 100 || 0);
  const excessCents = amountCents - balanceDueCents;
  return <div className="rounded-xl border border-[#e4d8c8] bg-white p-3">
    <p className="text-xs font-semibold uppercase tracking-[.1em] text-[#806f61]">Registrar pagamento (divida em quantas partes precisar)</p>
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{BILL_METHODS.map(([value, label]) => <button type="button" key={value} onClick={() => setMethod(value)} className={`rounded-lg border px-2 py-2 text-xs font-semibold transition ${method === value ? "border-primary bg-[#fdf1eb] text-[#9f3d26]" : "border-[#e0d5c5]"}`}>{label}</button>)}</div>
    <div className="mt-2 grid grid-cols-2 gap-2"><div><Label className="text-xs">Valor</Label><Input value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal" className="mt-1 h-9 rounded-lg bg-white text-sm" /></div><div><Label className="text-xs">Quem pagou (opcional)</Label><Input value={payerLabel} onChange={event => setPayerLabel(event.target.value)} placeholder="Ex.: Pessoa 1" className="mt-1 h-9 rounded-lg bg-white text-sm" /></div></div>
    {excessCents > 0 && !record.isPending && <p role="alert" className="mt-2 text-xs font-medium text-[#a43720]">O valor passa do saldo da comanda ({money(balanceDueCents)}).{method === "CASH" ? ` Se recebeu ${money(amountCents)}, o troco é ${money(excessCents)}.` : ""} Registre no máximo o saldo.</p>}
    <Button size="sm" disabled={record.isPending || amountCents <= 0 || excessCents > 0} onClick={() => record.mutate({ sessionId, method, amountCents, payerLabel: payerLabel || undefined, operationId: operationIdRef.current })} className="mt-2 h-9 rounded-lg bg-primary text-xs hover:bg-primary-hover">{isRetryingOffline(record) ? "Tentando de novo…" : record.isPending ? "Registrando…" : "Registrar pagamento"}</Button>
    {isRetryingOffline(record) ? <div className="mt-2"><OfflineRetryNotice stale={recordStale} /></div> : <MutationErrorNotice error={record.error} className="mt-2 text-xs text-red-700" />}
  </div>;
}

function SessionDrawer({ sessionId, tableLabel, onClose }: { sessionId: number; tableLabel: string; onClose: () => void }) {
  const utils = trpc.useUtils();
  const detail = trpc.admin.sessionDetail.useQuery({ sessionId }, { refetchInterval: 8000 });
  // Guard explícito de status (no-op se repetido, ver closeTableSession/
  // cancelTableSession em server/db/tableSessions.ts) — seguro repetir, só
  // retry automático, sem fila de recuperação. Fase C do offline-first, ver
  const settings = trpc.catalog.settings.useQuery();
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);
  const closeSession = trpc.admin.closeSession.useMutation({ ...offlineResilienceMutationOptions(offlineResilienceEnabled), onSuccess: () => { void utils.admin.operationalSnapshot.invalidate(); toast.success("Comanda fechada."); onClose(); }, onError: error => toast.error(error.message) });
  const cancelSession = trpc.admin.cancelSession.useMutation({ ...offlineResilienceMutationOptions(offlineResilienceEnabled), onSuccess: () => { void utils.admin.operationalSnapshot.invalidate(); toast.success("Comanda cancelada."); onClose(); }, onError: error => toast.error(error.message) });
  const data = detail.data;
  const [confirmingClose, setConfirmingClose] = useState(false);
  const unservedCount = data?.orders.filter(order => order.status !== "COMPLETED" && order.status !== "CANCELLED").length ?? 0;
  // tableId só existe depois que detail.data carrega — hook precisa de
  // chamada incondicional (regra dos hooks), então usa um id inválido (0,
  // nunca persistido de verdade, ver isEntryValid em pendingOrderQueue.ts)
  // como placeholder enquanto a comanda ainda não carregou.
  const pendingRound = usePendingDisplaySnapshot<PendingRoundDisplaySnapshot>({ type: "admin.addManualRound", tableId: data?.table?.id ?? 0 });
  return <Dialog open onOpenChange={value => { if (!value) onClose(); }}><DialogContent className="max-h-[92vh] w-full min-w-0 overflow-x-hidden overflow-y-auto rounded-2xl bg-[#fffdf8] sm:max-w-2xl">
    <DialogHeader><p className="text-xs font-bold uppercase tracking-[.16em] text-primary">Comanda</p><DialogTitle className="font-display text-3xl">{tableLabel}</DialogTitle></DialogHeader>
    {detail.isLoading || !data ? <div className="grid place-items-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div> : <div className="mt-4 min-w-0 space-y-4">
      <div className="rounded-xl border border-[#e4d8c8] bg-white p-3"><h3 className="text-sm font-semibold">Rodadas pedidas</h3><div className="mt-2 space-y-2">{pendingRound && <PendingRoundCard pending={pendingRound} />}{data.orders.length ? data.orders.map(order => <div key={order.id} className="flex items-center justify-between gap-2 border-t border-[#f1e9dc] pt-2 first:border-0 first:pt-0 text-sm"><div className="min-w-0 flex-1"><span className="font-medium">{ORDER_STATUS_LABEL[order.status] ?? order.status}</span><span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-[#a08f7e]">{ORIGIN_LABEL[order.origin] ?? order.origin}</span><p className="truncate text-xs text-muted-foreground">{order.items.map(item => `${item.quantity}× ${item.productName}`).join(" · ")}</p></div><strong className="shrink-0">{money(order.totalCents)}</strong></div>) : !pendingRound && <p className="text-xs text-muted-foreground">Nenhuma rodada ainda.</p>}</div></div>
      <div className="rounded-xl bg-[#17120e] p-4 text-[#fffaf3]"><div className="flex justify-between text-sm"><span>Total da comanda</span><span className="font-bold text-[#e9c98f]">{money(data.totalCents)}</span></div><div className="mt-1 flex justify-between text-xs text-[#cdbfac]"><span>Pago</span><span>{money(data.paidCents)}</span></div><div className="mt-1 flex justify-between text-xs text-[#cdbfac]"><span>Saldo</span><span>{money(data.balanceDueCents)}</span></div></div>
      <div><h3 className="text-sm font-semibold">Lançar nova rodada</h3><div className="mt-2"><CartProvider storageKey={`mm-staff-table-round-${data.table?.id}`}><AddRoundForm tableId={data.table!.id} sessionId={sessionId} tableLabel={tableLabel} onDone={() => void detail.refetch()} /></CartProvider></div></div>
      {data.balanceDueCents > 0 && <div><h3 className="text-sm font-semibold">Fechar conta</h3><div className="mt-2"><RecordPaymentForm sessionId={sessionId} balanceDueCents={data.balanceDueCents} /></div></div>}
      {data.billPayments.length > 0 && <div className="rounded-xl border border-[#e4d8c8] bg-white p-3"><h3 className="text-sm font-semibold">Pagamentos registrados</h3><div className="mt-2 space-y-1 text-xs text-muted-foreground">{data.billPayments.map(payment => <p key={payment.id}>{payment.payerLabel ? `${payment.payerLabel} · ` : ""}{money(payment.amountCents)} — {BILL_METHOD_LABEL[payment.method] ?? payment.method}</p>)}</div></div>}
      <div className="flex flex-wrap gap-2 border-t border-[#eee4d8] pt-4"><Button disabled={data.balanceDueCents > 0 || closeSession.isPending} onClick={() => {
        // Aviso na própria tela, não window.confirm: a janela do navegador
        // consumiria o toque que libera a aba do comprovante logo abaixo.
        if (unservedCount > 0 && !confirmingClose) { setConfirmingClose(true); return; }
        // Mesma técnica de RestaurantOrders.tsx: abre a aba em branco aqui
        // (gesto real do usuário, senão o navegador bloqueia), navega pra
        // URL de verdade só depois que a comanda fechar de verdade. Qualquer
        // pedido da comanda serve de âncora pro comprovante.
        const anchorOrderId = data.orders[0]?.id;
        const printTab = anchorOrderId ? window.open("", "_blank") : null;
        closeSession.mutate({ sessionId }, { onSuccess: () => { if (printTab && anchorOrderId) printTab.location.href = `/admin/comprovante/${anchorOrderId}?autoprint=1`; }, onError: () => printTab?.close() });
      }} className="h-10 rounded-xl bg-[#3f7a52] hover:bg-[#2f5d3e]"><ReceiptText className="mr-1.5 h-4 w-4" />{closeSession.isPending ? "Fechando…" : confirmingClose && unservedCount > 0 ? "Fechar mesmo assim" : "Fechar comanda"}</Button><Button variant="outline" disabled={cancelSession.isPending} onClick={() => { if (window.confirm("Cancelar esta comanda? Os pedidos ainda não servidos serão cancelados e saem da cozinha. Tudo continua no histórico, e a mesa volta a ficar livre.")) cancelSession.mutate({ sessionId }); }} className="h-10 rounded-xl border-red-200 text-red-700 hover:bg-red-50"><XCircle className="mr-1.5 h-4 w-4" />Cancelar comanda</Button></div>
      {confirmingClose && unservedCount > 0 && <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{unservedCount === 1 ? "1 rodada ainda não foi servida." : `${unservedCount} rodadas ainda não foram servidas.`} O que não foi servido continua na fila da cozinha até ser concluído.</p>}
      {data.balanceDueCents > 0 && <p className="text-xs text-[#a43720]">Registre o pagamento do saldo restante antes de fechar a comanda.</p>}
    </div>}
  </DialogContent></Dialog>;
}

export default function TableMapManager() {
  const utils = trpc.useUtils();
  // Mesma consulta de RestaurantOrders.tsx/ServiceRequestsPanel acima (mesmo
  // input `undefined`, mesmo refetchInterval) — compartilhada via cache do
  // React Query, não é um 3º polling separado.
  const snapshot = useOperationalSnapshot({ enabled: true });
  const tables = { data: snapshot.data?.tables, isLoading: snapshot.isLoading, error: snapshot.error };
  const [openSessionId, setOpenSessionId] = useState<{ id: number; label: string } | null>(null);
  const [openSectors, setOpenSectors] = useState<Set<string>>(new Set());
  const toggleSector = (sector: string) => setOpenSectors(current => { const next = new Set(current); if (next.has(sector)) next.delete(sector); else next.add(sector); return next; });
  // Idempotente (getOrOpenSessionForTable, server/db/tableSessions.ts):
  // retorna a comanda já aberta da mesa em vez de abrir outra — seguro
  // repetir, só retry automático, sem fila de recuperação. Fase C do
  // offline-first.
  const settings = trpc.catalog.settings.useQuery();
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);
  const seatTable = trpc.admin.seatTable.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onSuccess: (result, variables) => {
      void utils.admin.operationalSnapshot.invalidate();
      const label = tables.data?.find(row => row.table.id === variables.tableId)?.table.label ?? "Mesa";
      setOpenSessionId({ id: result.sessionId, label });
    },
    onError: error => toast.error(error.message),
  });
  const bySector = useMemo(() => {
    // `data` extraído numa variável local antes de usar em posição de tipo
    // (`typeof data`) — referenciar `tables.data` direto num tipo dentro do
    // callback confundia o exhaustive-deps, que pedia a dependência em
    // `tables` inteiro (identidade instável a cada render do react-query,
    // recalcularia à toa) em vez de só `tables.data` (já suficiente aqui).
    const data = tables.data ?? [];
    const groups = new Map<string, typeof data>();
    for (const row of data) { const key = row.table.sector || "Sem setor"; if (!groups.has(key)) groups.set(key, []); groups.get(key)!.push(row); }
    return Array.from(groups.entries());
  }, [tables.data]);

  if (tables.isLoading) return <div className="grid place-items-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  // Só sem mapa nenhum: uma atualização que falha não apaga o que já está na tela.
  if (tables.error && !tables.data) return <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-10 text-center text-sm text-red-700">Não foi possível carregar o mapa de mesas agora. {tables.error.message}</div>;
  if (!tables.data?.length) return <div className="rounded-2xl border border-dashed border-[#d9cdbc] bg-[#fffdfa] p-10 text-center"><UtensilsCrossed className="mx-auto h-8 w-8 text-[#b89e7a]" /><p className="mt-3 font-semibold">Nenhuma mesa cadastrada ainda.</p><p className="mt-1 text-sm text-muted-foreground">Cadastre as mesas do salão em Admin → Mesas.</p></div>;

  const now = Date.now();
  return <div className="space-y-6">
    {snapshot.isOffline && <OfflineSnapshotBanner cachedAt={snapshot.cachedAt} />}
    {tables.error ? <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">Não foi possível atualizar o mapa de mesas; mostrando o último carregado. {tables.error.message}</p> : null}
    <ServiceRequestsPanel onOpenSession={setOpenSessionId} />
    {bySector.map(([sector, rows]) => {
      const isOpen = openSectors.has(sector);
      const occupiedCount = rows.filter(row => row.session).length;
      return <section key={sector} className="overflow-hidden rounded-2xl border border-[#e4d8c8] bg-[#fffdf8]">
        <button type="button" onClick={() => toggleSector(sector)} aria-expanded={isOpen} className="flex w-full items-center justify-between gap-3 p-3 text-left transition-colors hover:bg-[#f6ede0]">
          <h3 className="text-sm font-bold uppercase tracking-[.1em] text-[#806f61]">{sector}</h3>
          <div className="flex shrink-0 items-center gap-3">
            <Badge variant="outline" className="rounded-full text-[10px]">{occupiedCount}/{rows.length} ocupadas</Badge>
            <ChevronDown className={`h-4 w-4 text-[#8a5c3f] transition-transform duration-300 ${isOpen ? "rotate-180" : ""}`} />
          </div>
        </button>
        <div className={`grid transition-all duration-300 ease-in-out ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
          <div className="overflow-hidden">
            <div className="grid grid-cols-2 gap-3 border-t border-[#eee5d9] p-3 sm:grid-cols-3 lg:grid-cols-4">{rows.map(row => {
              const late = Boolean(row.oldestActiveOrderAt) && now - row.oldestActiveOrderAt! > LATE_THRESHOLD_MS;
              return <button type="button" key={row.table.id} onClick={() => row.session ? setOpenSessionId({ id: row.session.id, label: row.table.label }) : seatTable.mutate({ tableId: row.table.id })} disabled={(!row.session && row.table.status !== "FREE") || seatTable.isPending} className={`relative rounded-2xl border p-3 text-left transition hover:shadow-md disabled:opacity-60 ${STATUS_TONE[row.table.status] ?? STATUS_TONE.FREE}`}>
                <div className="flex items-center justify-between gap-2"><strong className="font-display text-lg">{row.table.label}</strong><Badge variant="outline" className="border-current text-[10px]">{STATUS_LABEL[row.table.status] ?? row.table.status}</Badge></div>
                <p className="mt-1 text-xs text-muted-foreground">{row.table.capacity} lugares</p>
                {row.session && <p className="mt-2 text-sm font-semibold">{money(row.totalCents)} · {elapsedLabel(row.session.openedAt, now)}</p>}
                {row.minutesToReservation !== null && row.minutesToReservation <= 60 && <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-sky-800"><CalendarClock className="h-3 w-3" />Reserva em {row.minutesToReservation}min</p>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {late && <span className="flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white"><AlertTriangle className="h-3 w-3" />Atrasado</span>}
                  {row.hasPendingOrder && <span className="flex items-center gap-1 rounded-full bg-sky-600 px-2 py-0.5 text-[10px] font-bold text-white"><ShoppingBag className="h-3 w-3" />Novo pedido</span>}
                  {row.session?.status === "AWAITING_PAYMENT" && <span className="flex items-center gap-1 rounded-full bg-rose-700 px-2 py-0.5 text-[10px] font-bold text-white"><ReceiptText className="h-3 w-3" />Conta</span>}
                  {row.waiterRequested && <span className="flex items-center gap-1 rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-bold text-white"><BellRing className="h-3 w-3" />Garçom</span>}
                </div>
              </button>;
            })}</div>
          </div>
        </div>
      </section>;
    })}
    {openSessionId && <SessionDrawer sessionId={openSessionId.id} tableLabel={openSessionId.label} onClose={() => setOpenSessionId(null)} />}
  </div>;
}
