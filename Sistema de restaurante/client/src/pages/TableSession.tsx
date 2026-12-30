import { Button } from "@/components/ui/button";
import { CartProvider, useCart } from "@/contexts/CartContext";
import CategoryRail from "@/components/CategoryRail";
import PromotionStrip from "@/components/PromotionStrip";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogOverlay, DialogPanel, DialogTitle } from "@/components/ui/dialog";
import { useReturnFocus } from "@/hooks/useReturnFocus";
import { useTheme } from "@/contexts/ThemeContext";
import EmptyMenu from "@/components/EmptyMenu";
import ProductDialog from "@/components/ProductDialog";
import OfflineNotice from "@/components/OfflineNotice";
import { queryLoadState } from "@/lib/queryLoadState";
import { trpc } from "@/lib/trpc";
import { applyColorTheme } from "@/lib/applyColorTheme";
import { generateClientId } from "@/lib/randomId";
import { isRetryingOffline, offlineResilienceMutationOptions } from "@/lib/offlineRetry";
import { clearPendingOrder, persistPendingOrder, persistPendingOrderDisplay, resumeOrCreateOperationId, PENDING_ORDER_SCHEMA_VERSION, PENDING_ORDER_WINDOW_MS, type PendingRoundDisplaySnapshot } from "@/lib/pendingOrderQueue";
import { useStaleRetryWarning } from "@/hooks/useStaleRetryWarning";
import { usePendingDisplaySnapshot } from "@/hooks/usePendingCounterOrder";
import { OfflineRetryNotice } from "@/components/OfflineRetryNotice";
import { MutationErrorNotice } from "@/components/MutationErrorNotice";
import { PendingRoundCard } from "@/components/PendingRoundCard";
import { isMarcaBackground, MARCA_GRADIENT } from "@shared/colorThemes";
import { ArrowLeft, BellRing, Loader2, Minus, Plus, ReceiptText, ShoppingBag, Trash2, UtensilsCrossed, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useRoute } from "wouter";
import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const STATUS_LABEL: Record<string, string> = { PENDING: "Aguardando aceite", ACCEPTED: "Aceito pela cozinha", PREPARING: "Em preparo", READY_FOR_PICKUP: "Pronto — a caminho da mesa", COMPLETED: "Servido", CANCELLED: "Cancelado" };

function Loading() { return <div className="grid min-h-screen place-items-center bg-background"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>; }

/**
 * Tela inicial ao ler o QR Code da mesa — logo do restaurante + 3 ações
 * diretas, em vez de já cair direto na busca de produtos. "Chamar garçom" e
 * "Pedir a conta" agem na hora, sem precisar entrar na tela de pedido.
 */
function TableLanding({ token, onOrder }: { token: string; onOrder: () => void }) {
  const utils = trpc.useUtils();
  const settings = trpc.catalog.settings.useQuery();
  const marca = isMarcaBackground(settings.data?.customBackgroundColor);
  useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);
  const resolve = trpc.table.resolve.useQuery({ token }, { refetchInterval: 12000 });
  const requestBill = trpc.table.requestBill.useMutation({
    onSuccess: () => { void utils.table.resolve.invalidate({ token }); toast.success("Conta solicitada. A equipe já foi avisada."); },
    onError: error => toast.error(error.message),
  });
  const callWaiter = trpc.table.callWaiter.useMutation({
    onSuccess: () => { void utils.table.resolve.invalidate({ token }); toast.success("Garçom chamado! Já estamos indo até a mesa."); },
    onError: error => toast.error(error.message),
  });

  const loadState = queryLoadState(resolve);
  if (loadState === "offline") return <OfflineNotice />;
  if (loadState === "loading") return <Loading />;
  if (resolve.error || !resolve.data) {
    return <div role="alert" className="grid min-h-screen place-items-center bg-background p-6 text-center"><div><UtensilsCrossed className="mx-auto h-9 w-9 text-[#b89e7a]" /><h1 className="mt-4 font-display text-2xl font-bold">Mesa não encontrada</h1><p className="mt-2 max-w-sm text-sm text-muted-foreground">{resolve.error?.message ?? "Confira o QR Code ou peça ajuda à equipe."}</p></div></div>;
  }
  const { table, waiterRequested, session } = resolve.data;
  const billRequested = session?.status === "AWAITING_PAYMENT";

  return <div className="grid min-h-screen place-items-center bg-background p-6" style={marca ? { background: MARCA_GRADIENT } : undefined}><div className="w-full max-w-sm text-center">
    <img src={settings.data?.logoUrl || "/comandiva-icon.png"} alt="Logotipo do restaurante" className="mx-auto h-16 w-16 object-contain" />
    <p className="mt-4 text-xs font-bold uppercase tracking-[.18em] text-primary">{table.sector || "Salão"}</p>
    <h1 className="mt-1 font-display text-3xl font-bold">{table.label}</h1>
    <p className="mt-2 text-sm text-muted-foreground">O que você quer fazer?</p>
    <div className="mt-6 space-y-3">
      <button type="button" onClick={onOrder} className="flex w-full items-center gap-3 rounded-2xl border border-[#e0d5c5] bg-[#fffdf8] p-4 text-left text-[#231d18] shadow-[0_8px_22px_rgba(53,34,17,.06)] transition hover:border-primary hover:bg-[#fdf1eb]"><img src="/mesa-cardapio-icon.png" alt="" className="h-10 w-10 shrink-0 object-contain" /><span><span className="block text-sm font-bold">Ver cardápio e pedir</span><span className="block text-xs text-[#736452]">Busque os itens e envie seu pedido pra cozinha</span></span></button>
      <button type="button" disabled={waiterRequested || callWaiter.isPending} onClick={() => callWaiter.mutate({ token })} className="flex w-full items-center gap-3 rounded-2xl border border-[#e0d5c5] bg-[#fffdf8] p-4 text-left text-[#231d18] shadow-[0_8px_22px_rgba(53,34,17,.06)] transition hover:border-primary hover:bg-[#fdf1eb] disabled:opacity-60"><img src="/mesa-garcom-icon.png" alt="" className="h-10 w-10 shrink-0 object-contain" /><span><span className="block text-sm font-bold">{waiterRequested ? "Garçom já chamado" : callWaiter.isPending ? "Chamando…" : "Chamar garçom"}</span><span className="block text-xs text-[#736452]">Alguém da equipe vem até a mesa</span></span></button>
      <button type="button" disabled={!session || billRequested || requestBill.isPending} onClick={() => requestBill.mutate({ token })} className="flex w-full items-center gap-3 rounded-2xl border border-[#e0d5c5] bg-[#fffdf8] p-4 text-left text-[#231d18] shadow-[0_8px_22px_rgba(53,34,17,.06)] transition hover:border-primary hover:bg-[#fdf1eb] disabled:opacity-60"><img src="/mesa-comanda-icon.jpg" alt="" className="h-10 w-10 shrink-0 rounded-lg object-contain" /><span><span className="block text-sm font-bold">{billRequested ? "Conta já solicitada" : requestBill.isPending ? "Chamando…" : "Pedir a conta"}</span><span className="block text-xs text-[#736452]">{session ? "Fecha tudo que já foi pedido nessa mesa" : "Disponível depois do primeiro pedido"}</span></span></button>
    </div>
  </div></div>;
}

function TableSessionContent({ token, onBack }: { token: string; onBack: () => void }) {
  const utils = trpc.useUtils();
  const resolve = trpc.table.resolve.useQuery({ token }, { refetchInterval: 12000 });
  const catalog = trpc.catalog.list.useQuery();
  const settings = trpc.catalog.settings.useQuery();
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);
  const marca = isMarcaBackground(settings.data?.customBackgroundColor);
  useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);
  const categories = (catalog.data ?? []) as MenuCategory[];
  const { theme } = useTheme();
  const hasCustomBg = Boolean(settings.data?.customBackgroundColor);
  const { items, subtotalCents, updateQuantity, removeItem, clearCart } = useCart();
  const [selectedProduct, setSelectedProduct] = useState<MenuProduct | null>(null);
  const [showCart, setShowCart] = useState(false);
  const returnFocus = useReturnFocus();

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
        totalCents: subtotalCents,
        items: items.map(item => ({ name: item.name, quantity: item.quantity })),
      });
      persistPendingOrder({ type: "table.addRound", token, payload: variables, createdAt: now, itemCount: items.length, schemaVersion: PENDING_ORDER_SCHEMA_VERSION });
    },
    onSettled: () => { startedAtRef.current = null; if (offlineResilienceEnabled) clearPendingOrder({ type: "table.addRound", token }); },
    onSuccess: () => {
      operationIdRef.current = generateClientId();
      clearCart();
      setShowCart(false);
      void utils.table.resolve.invalidate({ token });
      toast.success(startedAtRef.current !== null && Date.now() - startedAtRef.current > PENDING_ORDER_WINDOW_MS ? "Pedido enviado após uma queda de conexão longa — confira a comanda, o valor pode ter mudado." : "Pedido enviado para a cozinha!");
    },
    onError: error => toast.error(error.message),
  });
  const addRoundStale = useStaleRetryWarning(isRetryingOffline(addRound), startedAtRef.current);
  const requestBill = trpc.table.requestBill.useMutation({
    onSuccess: () => { void utils.table.resolve.invalidate({ token }); toast.success("Conta solicitada. A equipe já foi avisada."); },
    onError: error => toast.error(error.message),
  });
  const callWaiter = trpc.table.callWaiter.useMutation({
    onSuccess: () => { void utils.table.resolve.invalidate({ token }); toast.success("Garçom chamado! Já estamos indo até a mesa."); },
    onError: error => toast.error(error.message),
  });
  const pendingRound = usePendingDisplaySnapshot<PendingRoundDisplaySnapshot>({ type: "table.addRound", token });

  const loadState = queryLoadState(resolve);
  if (loadState === "offline") return <OfflineNotice />;
  if (loadState === "loading") return <Loading />;
  if (resolve.error || !resolve.data) {
    return <div role="alert" className="grid min-h-screen place-items-center bg-background p-6 text-center"><div><UtensilsCrossed className="mx-auto h-9 w-9 text-[#b89e7a]" /><h1 className="mt-4 font-display text-2xl font-bold">Mesa não encontrada</h1><p className="mt-2 max-w-sm text-sm text-muted-foreground">{resolve.error?.message ?? "Confira o QR Code ou peça ajuda à equipe."}</p></div></div>;
  }

  const { table, orders, totalCents, balanceDueCents, session, waiterRequested } = resolve.data;
  const billRequested = session?.status === "AWAITING_PAYMENT";
  const submitRound = () => {
    if (!items.length) return;
    addRound.mutate({ token, items: items.map(item => ({ productId: item.productId, quantity: item.quantity, addonOptionIds: item.addons.map(addon => addon.id), note: item.note })), operationId: operationIdRef.current });
  };
  const roundLabel = isRetryingOffline(addRound) ? "Sem conexão, tentando de novo…" : addRound.isPending ? "Enviando…" : "Enviar pedido";

  return <div className={`mm-storefront min-h-screen overflow-x-hidden pb-28 ${theme === "dark" ? "theme-dark" : "theme-light"}`} style={marca ? { background: MARCA_GRADIENT } : undefined}>
    <header className={`sticky top-0 z-40 border-b border-white/15 backdrop-blur ${marca ? "text-[#fffaf3]" : hasCustomBg ? "border-foreground/15 text-foreground" : "bg-[#15120f]/95 text-[#fffaf3]"}`} style={marca ? { background: MARCA_GRADIENT } : hasCustomBg ? { background: "color-mix(in srgb, var(--primary) 16%, var(--background))", borderBottom: "3px solid var(--primary)" } : undefined}><div className={`page-shell flex min-h-14 items-center justify-between gap-3 py-2 sm:min-h-16 ${marca ? "sm:py-5" : "sm:py-3"}`}><div className="flex min-w-0 flex-col items-start gap-1 sm:gap-2"><div className="flex items-center gap-1.5 sm:gap-2"><button type="button" onClick={onBack} aria-label="Voltar" className="rounded-lg p-1 hover:bg-white/10"><ArrowLeft className="h-4 w-4" /></button><img src={settings.data?.logoUrl || "/comandiva-icon.png"} alt="Logotipo do restaurante" className="h-7 w-7 shrink-0 object-contain sm:h-10 sm:w-10" /><span className="font-display text-base font-bold tracking-tight sm:text-xl">Comandiva</span><span className="ml-1 rounded-full border border-white/25 px-2 py-0.5 text-[11px] font-semibold">{table.label}</span></div><ThemeSwitcher onTintedChrome={hasCustomBg && !marca} /></div><div className="flex items-center gap-2 sm:gap-3"><button type="button" disabled={waiterRequested || callWaiter.isPending} onClick={() => callWaiter.mutate({ token })} className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition disabled:opacity-60 ${marca || !hasCustomBg ? "border-white/15 text-[#e6d9c8] hover:bg-white/10 hover:text-white" : "border-foreground/25 text-foreground hover:bg-foreground/10"}`}><BellRing className="h-4 w-4" /><span className="hidden sm:inline">{waiterRequested ? "Garçom já chamado" : callWaiter.isPending ? "Chamando…" : "Chamar garçom"}</span></button><button type="button" onClick={() => setShowCart(true)} className="relative rounded-xl bg-primary p-2.5 transition hover:bg-primary-hover-light" style={marca ? { background: MARCA_GRADIENT } : undefined} aria-label="Abrir sacola"><ShoppingBag className="h-5 w-5" />{items.length > 0 && <span className="absolute -right-2 -top-2 grid h-5 min-w-5 place-items-center rounded-full bg-[#e9c98f] px-1 text-[11px] font-bold text-[#261a0f]">{items.reduce((sum, item) => sum + item.quantity, 0)}</span>}</button></div></div></header>
    {settings.data && !settings.data.isAcceptingOrders && <div className="bg-amber-100 px-4 py-2.5 text-center text-sm font-semibold text-amber-900">No momento não estamos recebendo novos pedidos.</div>}
    <main>
      <section className="relative isolate min-h-[140px] overflow-hidden bg-[#15120f] text-[#fffaf3] sm:min-h-[260px]"><div className="absolute inset-0 opacity-70"><img src="/assets/pubx/hero-brand-burger-v2.webp" alt="" aria-hidden="true" className="h-full w-full object-cover object-[92%_center] sm:object-[78%_22%]" /></div><div className="absolute inset-0 bg-gradient-to-r from-[#15120f] via-[#15120f]/85 to-[#15120f]/25" /><div className="page-shell relative flex min-h-[140px] flex-col justify-center py-4 sm:min-h-[260px] sm:py-10"><Badge className="w-fit rounded-full border border-[#e9c98f]/40 bg-[#e9c98f]/10 px-2.5 py-0.5 text-[10px] font-medium text-[#f1d7aa] sm:px-3 sm:py-1 sm:text-xs">{table.sector || "Salão"} · {table.label}</Badge><h1 className="mt-2 max-w-xl font-display text-lg font-bold leading-[1.15] tracking-tight sm:mt-4 sm:text-4xl">Peça direto <span className="text-[#e9c98f]">da sua mesa</span>.</h1><p className="mt-1.5 max-w-md text-[11px] leading-5 text-[#d9ccba] sm:mt-3 sm:text-base">Escolha, adicione e envie para a cozinha. Você pode fazer quantas rodadas quiser — a conta fecha tudo junto no final.</p></div></section>
      <PromotionStrip categories={categories} onSelectProduct={setSelectedProduct} />
      {categories.length ? <CategoryRail categories={categories} onSelect={setSelectedProduct} /> : queryLoadState(catalog) === "ready" ? <EmptyMenu openingHours={settings.data?.openingHours} /> : null}
    </main>
    <div className="page-shell max-w-2xl py-2">

      {(orders.length > 0 || pendingRound) && <section className="mt-8"><h2 className="font-display text-xl font-bold">Sua comanda</h2><div className="mt-3 space-y-3">{pendingRound && <PendingRoundCard pending={pendingRound} />}{orders.map(order => <div key={order.id} className="rounded-2xl border border-[#e3d6c6] bg-[#fffdf8] p-4 text-[#231d18]"><div className="flex items-center justify-between gap-3"><span className="text-xs font-bold uppercase tracking-[.1em] text-primary">{STATUS_LABEL[order.status] ?? order.status}</span><strong className="text-sm">{money(order.totalCents)}</strong></div><p className="mt-2 text-xs leading-5 text-[#695b50]">{order.items.map(item => `${item.quantity}× ${item.productName}`).join(" · ")}</p></div>)}</div></section>}

      <div className="mt-8 rounded-2xl bg-[#17120e] p-5 text-[#fffaf3]"><div className="flex justify-between text-sm text-[#d2c4b0]"><span>Total da comanda</span><span>{money(totalCents)}</span></div>{balanceDueCents !== totalCents && <div className="mt-1 flex justify-between text-xs text-[#a7c9ab]"><span>Já pago</span><span>{money(totalCents - balanceDueCents)}</span></div>}<div className="mt-3 flex items-center justify-between border-t border-[#4a3d30] pt-3"><Button type="button" variant="outline" disabled={!session || billRequested || requestBill.isPending} onClick={() => requestBill.mutate({ token })} className="h-10 rounded-xl border-[#5c4b3a] bg-transparent text-xs text-[#fffaf3] hover:bg-[#2c241a]"><ReceiptText className="mr-2 h-3.5 w-3.5" />{billRequested ? "Conta já solicitada" : requestBill.isPending ? "Chamando…" : "Pedir a conta"}</Button></div></div>
    </div>

    {items.length > 0 && <div className="fixed inset-x-0 bottom-0 border-t border-[#3e3025] bg-[#17120e] p-4 text-[#fffaf3]"><div className="page-shell flex items-center justify-between gap-3"><button type="button" onClick={() => setShowCart(true)} className="flex items-center gap-2 text-sm font-semibold"><ShoppingBag className="h-4 w-4 text-[#e9c98f]" />{items.reduce((sum, item) => sum + item.quantity, 0)} item(ns) · {money(subtotalCents)}</button><Button disabled={addRound.isPending} onClick={submitRound} className="h-10 rounded-xl bg-primary hover:bg-primary-hover">{roundLabel}</Button></div></div>}

    <Dialog open={showCart} onOpenChange={setShowCart}><DialogOverlay className="z-40 bg-black/40" /><DialogPanel aria-describedby={undefined} {...returnFocus} className="fixed inset-x-0 bottom-0 z-50 max-h-[80vh] w-full overflow-y-auto rounded-t-2xl bg-[#fffdf8] p-5 text-[#231d18] sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"><div className="flex items-center justify-between gap-3"><DialogTitle className="font-display text-xl font-bold">Seu pedido</DialogTitle><button type="button" onClick={() => setShowCart(false)} aria-label="Fechar sacola" className="rounded-full p-2 hover:bg-[#f1eadf]"><X className="h-4 w-4" /></button></div><div className="mt-4 space-y-2">{items.map(item => { const unit = item.basePriceCents + item.addons.reduce((sum, addon) => sum + addon.priceCents, 0); return <div key={item.id} className="flex items-center gap-2 border-b border-[#f1e9dc] pb-2 last:border-0 last:pb-0"><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{item.name}</p>{item.addons.map(addon => <p key={addon.id} className="text-xs text-[#736452]">+ {addon.name}</p>)}</div><div className="flex items-center gap-1.5"><button type="button" onClick={() => updateQuantity(item.id, item.quantity - 1)} aria-label={`Diminuir quantidade de ${item.name}`} className="rounded-md border p-1 hover:bg-[#f3ece1]"><Minus className="h-3 w-3" /></button><span className="w-5 text-center text-sm">{item.quantity}</span><button type="button" onClick={() => updateQuantity(item.id, item.quantity + 1)} aria-label={`Aumentar quantidade de ${item.name}`} className="rounded-md border p-1 hover:bg-[#f3ece1]"><Plus className="h-3 w-3" /></button></div><span className="w-16 shrink-0 text-right text-sm font-semibold">{money(unit * item.quantity)}</span><button type="button" onClick={() => removeItem(item.id)} className="shrink-0 text-red-600 hover:text-red-800" aria-label="Remover item"><Trash2 className="h-3.5 w-3.5" /></button></div>; })}</div><div className="mt-4 flex items-center justify-between"><span className="text-sm font-bold">Subtotal: {money(subtotalCents)}</span><Button disabled={addRound.isPending} onClick={submitRound} className="h-10 rounded-xl bg-primary hover:bg-primary-hover">{roundLabel}</Button></div>{isRetryingOffline(addRound) ? <div className="mt-2"><OfflineRetryNotice stale={addRoundStale} /></div> : <MutationErrorNotice error={addRound.error} className="mt-2 text-xs text-red-700" />}</DialogPanel></Dialog>
    <ProductDialog product={selectedProduct} open={Boolean(selectedProduct)} onOpenChange={value => { if (!value) setSelectedProduct(null); }} />
  </div>;
}

function TableSessionRoot({ token }: { token: string }) {
  const [stage, setStage] = useState<"landing" | "ordering">("landing");
  if (stage === "landing") return <TableLanding token={token} onOrder={() => setStage("ordering")} />;
  return <TableSessionContent token={token} onBack={() => setStage("landing")} />;
}

export default function TableSession() {
  const [, params] = useRoute<{ token: string }>("/mesa/:token");
  if (!params?.token) return <Loading />;
  return <CartProvider storageKey={`mm-table-cart-${params.token}`}><TableSessionRoot token={params.token} /></CartProvider>;
}
