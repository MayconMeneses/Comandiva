import { MutationErrorNotice } from "@/components/MutationErrorNotice";
import OfflineNotice from "@/components/OfflineNotice";
import { OfflineRetryNotice } from "@/components/OfflineRetryNotice";
import { PendingRoundCard } from "@/components/PendingRoundCard";
import CartLines from "@/components/storefront/CartLines";
import CategoryGrid from "@/components/storefront/CategoryGrid";
import CategoryView from "@/components/storefront/CategoryView";
import MenuSheets from "@/components/storefront/MenuSheets";
import Offers from "@/components/storefront/Offers";
import Sheet from "@/components/storefront/Sheet";
import BillSheet from "@/components/table/BillSheet";
import TableBar from "@/components/table/TableBar";
import TableHeader from "@/components/table/TableHeader";
import TableHelpSheet from "@/components/table/TableHelpSheet";
import { CartProvider, useCart } from "@/contexts/CartContext";
import { useCartDiscount } from "@/hooks/useCartDiscount";
import { useMenuNavigation } from "@/hooks/useMenuNavigation";
import { useMenuOrdering } from "@/hooks/useMenuOrdering";
import { useMenuTheme } from "@/hooks/useMenuTheme";
import { usePendingDisplaySnapshot } from "@/hooks/usePendingCounterOrder";
import { useStaleRetryWarning } from "@/hooks/useStaleRetryWarning";
import type { MenuCategory } from "@/lib/menuTypes";
import { isRetryingOffline, offlineResilienceMutationOptions } from "@/lib/offlineRetry";
import { clearPendingOrder, persistPendingOrder, persistPendingOrderDisplay, resumeOrCreateOperationId, PENDING_ORDER_SCHEMA_VERSION, PENDING_ORDER_WINDOW_MS, type PendingRoundDisplaySnapshot } from "@/lib/pendingOrderQueue";
import { queryLoadState } from "@/lib/queryLoadState";
import { generateClientId } from "@/lib/randomId";
import { trpc } from "@/lib/trpc";
import "@/storefront.css";
import { BellRing, ChevronRight, ReceiptText, UtensilsCrossed } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useRoute } from "wouter";

/** Em cima, para não tapar os botões das folhas, que ficam embaixo. */
const ON_TOP = { position: "top-center" } as const;

function Screen({ children }: { children: ReactNode }) {
  const { theme } = useMenuTheme();
  return <div className="sf" data-tema={theme}>{children}</div>;
}
function Loading() { return <Screen><div className="sf-center" role="status"><span className="sf-spin" /><p>Preparando a mesa…</p></div></Screen>; }

/** A mesa do QR Code, com chamar o garçom e pedir a conta, iguais na entrada e dentro do cardápio. */
function useTable(token: string) {
  const utils = trpc.useUtils();
  const resolve = trpc.table.resolve.useQuery({ token }, { refetchInterval: 12000 });
  const refresh = () => void utils.table.resolve.invalidate({ token });
  const requestBill = trpc.table.requestBill.useMutation({
    onSuccess: () => { refresh(); toast.success("Conta solicitada. A equipe já foi avisada.", ON_TOP); },
    onError: error => toast.error(error.message, ON_TOP),
  });
  const callWaiter = trpc.table.callWaiter.useMutation({
    onSuccess: () => { refresh(); toast.success("Garçom chamado! Já estamos indo até a mesa.", ON_TOP); },
    onError: error => toast.error(error.message, ON_TOP),
  });
  const session = resolve.data?.session;
  const waiterRequested = Boolean(resolve.data?.waiterRequested);
  const billRequested = session?.status === "AWAITING_PAYMENT";
  return {
    resolve,
    refresh,
    waiter: { label: waiterRequested ? "Garçom já chamado" : callWaiter.isPending ? "Chamando…" : "Chamar garçom", disabled: waiterRequested || callWaiter.isPending, call: () => callWaiter.mutate({ token }) },
    bill: { label: billRequested ? "Conta já solicitada" : requestBill.isPending ? "Chamando…" : "Pedir a conta", disabled: !session || billRequested || requestBill.isPending, request: () => requestBill.mutate({ token }) },
  };
}

function TableProblem({ message }: { message?: string }) {
  return <Screen><div className="sf-center" role="alert"><UtensilsCrossed /><h1>Mesa não encontrada</h1><p>{message ?? "Confira o QR Code ou peça ajuda à equipe."}</p></div></Screen>;
}

/** Primeira tela ao ler o QR Code: ver o cardápio, chamar o garçom ou pedir a conta, sem precisar procurar. */
function TableLanding({ token, onOrder }: { token: string; onOrder: () => void }) {
  const settings = trpc.catalog.settings.useQuery();
  const { resolve, waiter, bill } = useTable(token);
  const loadState = queryLoadState(resolve);
  if (loadState === "offline") return <OfflineNotice />;
  if (loadState === "loading") return <Loading />;
  if (resolve.error || !resolve.data) return <TableProblem message={resolve.error?.message} />;
  return <Screen><div className="sf-app">
    <TableHeader logoUrl={settings.data?.logoUrl} table={resolve.data.table} />
    <main className="sf-step">
      <button type="button" className="sf-main sf-enter" onClick={onOrder}><UtensilsCrossed /><span>Ver cardápio e pedir</span><ChevronRight /></button>
      <div className="sf-help"><button type="button" disabled={waiter.disabled} onClick={waiter.call}><BellRing />{waiter.label}</button><button type="button" disabled={bill.disabled} onClick={bill.request}><ReceiptText /><span>{bill.label}{!resolve.data.session && <small>depois de pedir</small>}</span></button></div>
    </main>
  </div></Screen>;
}

function TableSessionContent({ token, onBack }: { token: string; onBack: () => void }) {
  const { resolve, refresh, waiter, bill } = useTable(token);
  const catalog = trpc.catalog.list.useQuery();
  const settings = trpc.catalog.settings.useQuery();
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);
  const categories = (catalog.data ?? []) as MenuCategory[];
  const { items, itemCount, subtotalCents, clearCart } = useCart();
  const { discountCents } = useCartDiscount(items);
  const { categoryId, sheet, openCategory, goHome, openSheet, closeSheet } = useMenuNavigation();
  const { added, openProduct, add, edit, openPromotion, quantityOf } = useMenuOrdering(categories, openSheet);

  // Uma mesa manda várias rodadas na mesma sessão — regenerar só no sucesso
  // evita que a rodada seguinte seja tratada como duplicata da anterior (ver
  // comentário em insertPricedOrder, server/routers/order.ts). A semente
  // reusa uma pendência salva (F5 com rodada pausada) em vez de sempre gerar
  // um id novo — ver client/src/lib/pendingOrderQueue.ts.
  const operationIdRef = useRef(offlineResilienceEnabled ? resumeOrCreateOperationId({ type: "table.addRound", token }) : generateClientId());
  // Teto de tempo pro retry em memória — ver client/src/hooks/useStaleRetryWarning.ts.
  const startedAtRef = useRef<number | null>(null);
  const addRound = trpc.table.addRound.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    onMutate: variables => {
      if (!offlineResilienceEnabled) return;
      const now = Date.now();
      startedAtRef.current = now;
      // Grava o snapshot de EXIBIÇÃO antes do payload de reenvio — mesma
      // ordem de NewCounterOrder.tsx (Fase 2): o evento de reatividade
      // dispara dentro de persistPendingOrder (abaixo), então quando o
      // cartão otimista reagir, os itens/total já precisam estar lá.
      persistPendingOrderDisplay<PendingRoundDisplaySnapshot>({ type: "table.addRound", token }, {
        tableLabel: resolve.data?.table.label ?? "",
        totalCents: subtotalCents - discountCents,
        items: items.map(item => ({ name: item.name, quantity: item.quantity })),
      });
      persistPendingOrder({ type: "table.addRound", token, payload: variables, createdAt: now, itemCount: items.length, schemaVersion: PENDING_ORDER_SCHEMA_VERSION });
    },
    onSettled: () => { startedAtRef.current = null; if (offlineResilienceEnabled) clearPendingOrder({ type: "table.addRound", token }); },
    onSuccess: () => {
      operationIdRef.current = generateClientId();
      clearCart();
      // Quem acabou de enviar vê na hora em que ponto o pedido está.
      if (sheet?.kind === "cart") openSheet({ kind: "bill" });
      refresh();
      toast.success(startedAtRef.current !== null && Date.now() - startedAtRef.current > PENDING_ORDER_WINDOW_MS ? "Pedido enviado após uma queda de conexão longa — confira a comanda, o valor pode ter mudado." : "Pedido enviado para a cozinha!", ON_TOP);
    },
    onError: error => toast.error(error.message, ON_TOP),
  });
  const addRoundStale = useStaleRetryWarning(isRetryingOffline(addRound), startedAtRef.current);
  const pendingRound = usePendingDisplaySnapshot<PendingRoundDisplaySnapshot>({ type: "table.addRound", token });

  const loadState = queryLoadState(resolve);
  if (loadState === "offline") return <OfflineNotice />;
  if (loadState === "loading") return <Loading />;
  if (resolve.error || !resolve.data) return <TableProblem message={resolve.error?.message} />;

  const { table, orders, totalCents, balanceDueCents } = resolve.data;
  const submitRound = () => {
    if (!items.length) return;
    addRound.mutate({ token, items: items.map(item => ({ productId: item.productId, quantity: item.quantity, addonOptionIds: item.addons.map(addon => addon.id), note: item.note })), operationId: operationIdRef.current });
  };
  const roundLabel = isRetryingOffline(addRound) ? "Sem conexão, tentando de novo…" : addRound.isPending ? "Enviando…" : "Enviar para a cozinha";
  const inCategory = categories.some(category => category.id === categoryId);
  const catalogState = queryLoadState(catalog);

  return <Screen>
    <div className="sf-app">
      {!inCategory && <TableHeader logoUrl={settings.data?.logoUrl} table={table} onBack={onBack} />}
      {settings.data?.isAcceptingOrders === false && <p className="sf-notice">No momento não estamos recebendo novos pedidos.</p>}
      <main>
        {inCategory ? <CategoryView categories={categories} categoryId={categoryId!} quantityOf={quantityOf} onOpenCategory={openCategory} onOpenProduct={openProduct} onAdd={add} />
          : categories.length ? <><CategoryGrid categories={categories} onOpen={openCategory} /><Offers onOpenPromotion={openPromotion} onOpenEvent={event => openSheet({ kind: "event", event })} /></>
            : catalogState === "loading" ? <p className="sf-info" role="status">Preparando o cardápio…</p>
              : catalogState === "ready" ? <section className="sf-empty"><h2>Estamos fechados no momento.</h2><p>Nada do cardápio está disponível agora{settings.data?.openingHours ? `. Funcionamos: ${settings.data.openingHours}` : ""}.</p></section>
                : <section className="sf-empty" role="alert"><h2>Não foi possível abrir o cardápio.</h2><p>Atualize a página ou chame o garçom.</p></section>}
      </main>
    </div>
    <TableBar itemCount={itemCount} totalCents={subtotalCents - discountCents} onHome={goHome} onSearch={() => openSheet({ kind: "search" })} onHelp={() => openSheet({ kind: "help" })} onBill={() => openSheet({ kind: "bill" })} onCart={() => openSheet({ kind: "cart" })} />
    <MenuSheets sheet={sheet} categories={categories} added={added} onPick={product => openProduct(product)} onClose={closeSheet} />
    {sheet?.kind === "cart" && <Sheet title="Seu pedido" onClose={closeSheet} footer={<button type="button" className="sf-main sf-main-center" disabled={addRound.isPending} onClick={items.length ? submitRound : closeSheet}>{items.length ? roundLabel : "Voltar ao cardápio"}</button>}>
      <CartLines onEdit={edit} />
      {isRetryingOffline(addRound) ? <OfflineRetryNotice stale={addRoundStale} className="sf-alert" /> : <MutationErrorNotice error={addRound.error} className="sf-alert" />}
    </Sheet>}
    {sheet?.kind === "bill" && <BillSheet rounds={orders} pending={pendingRound && <div className="sf-pending"><PendingRoundCard pending={pendingRound} /></div>} totalCents={totalCents} balanceDueCents={balanceDueCents} billLabel={bill.label} billDisabled={bill.disabled} onRequestBill={bill.request} onClose={closeSheet} />}
    {sheet?.kind === "help" && <TableHelpSheet waiterLabel={waiter.label} waiterDisabled={waiter.disabled} onCallWaiter={waiter.call} onClose={closeSheet} />}
  </Screen>;
}

type TableHistory = { tableMenu?: boolean; menuCategory?: number; menuSheet?: string };
const inMenu = () => { const state = window.history.state as TableHistory | null; return Boolean(state && (state.tableMenu || state.menuCategory != null || state.menuSheet)); };

/** Entrada e cardápio. O cardápio entra no histórico, para o "voltar" do celular levar à entrada em vez de sair da mesa. */
function TableSessionRoot({ token }: { token: string }) {
  const [stage, setStage] = useState<"landing" | "ordering">("landing");
  useEffect(() => {
    if (inMenu()) window.history.replaceState(null, "");
    const onPop = () => setStage(inMenu() ? "ordering" : "landing");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  if (stage === "landing") return <TableLanding token={token} onOrder={() => { window.history.pushState({ tableMenu: true }, ""); window.scrollTo(0, 0); setStage("ordering"); }} />;
  return <TableSessionContent token={token} onBack={() => window.history.back()} />;
}

export default function TableSession() {
  const [, params] = useRoute<{ token: string }>("/mesa/:token");
  if (!params?.token) return <Loading />;
  return <CartProvider storageKey={`mm-table-cart-${params.token}`}><TableSessionRoot token={params.token} /></CartProvider>;
}
