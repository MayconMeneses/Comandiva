import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import TeamLoginCard from "@/components/TeamLoginCard";
import { LockedFeatureFullPage } from "@/components/admin/LockedFeature";
import { CancelledOrdersNotice } from "@/components/CancelledOrdersNotice";
import { SoundToggle } from "@/components/SoundToggle";
import { OfflineSnapshotBanner } from "@/components/OfflineSnapshotBanner";
import { KitchenCard, type KitchenOrder } from "@/components/kitchen/KitchenCard";
import { KitchenIndicators } from "@/components/kitchen/KitchenIndicators";
import { KitchenKeypadBar } from "@/components/kitchen/KitchenKeypadBar";
import { QueueRefreshError, QueueUnavailable } from "@/components/QueueStatus";
import { useKitchenKeypad } from "@/hooks/useKitchenKeypad";
import { useKitchenReady } from "@/hooks/useKitchenReady";
import { useNewIdAlert } from "@/hooks/useNewIdAlert";
import { useOperationalSnapshot } from "@/hooks/useOperationalSnapshot";
import { trpc } from "@/lib/trpc";
import { playCancelledSound, playNewOrderSound } from "@/lib/alertSound";
import { ArrowLeft, Loader2, LogOut, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";

function Loading() { return <div className="grid min-h-screen place-items-center bg-background"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>; }

function TeamLogin() {
  return <div className="grid min-h-screen place-items-center bg-background p-6"><div className="flex w-full max-w-md flex-col items-center"><TeamLoginCard title="Painel da cozinha" subtitle="Entre com o usuário e a senha cadastrados pelo responsável do Comandiva." submitLabel="Entrar na cozinha" /><a href="/" className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"><ArrowLeft className="h-3.5 w-3.5" />Voltar para o site</a></div></div>;
}

const TOUCH_KEY = "comandiva-kitchen-touch";
function readTouchMode() { try { return localStorage.getItem(TOUCH_KEY) === "on"; } catch { return false; } }

/**
 * Tela dedicada da cozinha — só o que já foi aceito (a decisão de aceitar é
 * do balcão/admin, não da cozinha) e ainda não ficou pronto, numa fila ÚNICA
 * ordenada pela hora exata do pedido (não por coluna de status) — pra quem
 * está cozinhando seguir sempre a ordem de chegada real, sem furar fila.
 *
 * A TV é só pra ver: "pronto" vem do teclado numérico (número do pedido +
 * Enter). Num tablet, "Usar toque" mostra um botão "Pronto" em cada cartão.
 */
export default function Kitchen() {
  const [, setLocation] = useLocation();
  const { user, loading, logout } = useAuth();
  const canOperate = user?.role === "admin" || user?.role === "staff";
  const settings = trpc.catalog.settings.useQuery();
  // Só o admin pode ler o plano: a equipe seria recusada e esperaria ~7 s de novas tentativas para ver os pedidos.
  const licenseSnapshot = trpc.admin.mySnapshot.useQuery(undefined, { enabled: user?.role === "admin" });
  const adminLock = licenseSnapshot.data?.lockedFeatures.kitchen;
  const snapshot = useOperationalSnapshot({ enabled: canOperate && !licenseSnapshot.isLoading && !adminLock });
  // A equipe não lê o plano; o servidor avisa junto dos pedidos quando o plano não tem cozinha.
  const locked = adminLock ?? (snapshot.data?.planAreas?.kitchen === false ? { requiredPlanName: "Profissional" } : undefined);
  const queue = locked ? [] : ((snapshot.data?.orders ?? []) as KitchenOrder[]).filter(order => (order.status === "ACCEPTED" || order.status === "PREPARING") && !order.readyAt).sort((a, b) => a.createdAt - b.createdAt);
  // `?? []`: um snapshot offline salvo antes deste campo existir não o traz.
  const cancellations = snapshot.data?.recentCancellations ?? [];
  const [dismissedIds, setDismissedIds] = useState<number[]>([]);
  // Sem dado ao vivo (carregando/offline) não compara — ver useNewIdAlert.
  const isLive = Boolean(snapshot.data) && !snapshot.isOffline;
  const newOrderIds = useNewIdAlert(isLive ? queue.map(order => order.id) : undefined, playNewOrderSound);
  useNewIdAlert(isLive ? cancellations.map(order => order.id) : undefined, playCancelledSound);
  const [touchMode, setTouchMode] = useState(readTouchMode);
  const toggleTouchMode = () => { const next = !touchMode; setTouchMode(next); try { localStorage.setItem(TOUCH_KEY, next ? "on" : "off"); } catch { /* preferência só desta sessão */ } };
  const ready = useKitchenReady(queue);
  const canMark = canOperate && !licenseSnapshot.isLoading && !locked;
  const typed = useKitchenKeypad({ enabled: canMark, onSubmit: ready.markNumber, onUndo: ready.undoLast });
  if (loading) return <Loading />;
  if (!canOperate) return <TeamLogin />;
  if (licenseSnapshot.isLoading) return <Loading />;

  return <div className="min-h-screen bg-background">
    {snapshot.isOffline && <OfflineSnapshotBanner cachedAt={snapshot.cachedAt} />}
    <header className="border-b border-[#3e3025] bg-[#17120e] text-[#fffaf3]"><div className="page-shell flex min-h-16 flex-wrap items-center justify-between gap-3 py-3"><button onClick={() => setLocation("/")} className="flex items-center gap-2 font-display text-xl font-bold"><img src={settings.data?.logoUrl || "/comandiva-icon.png"} alt="Logotipo Comandiva" className="h-9 w-9 shrink-0 object-contain" />Cozinha</button><div className="flex flex-wrap items-center gap-2"><span className="hidden text-xs text-[#d6c5af] sm:block">Operador: {user?.name}</span><SoundToggle /><Button variant="outline" aria-pressed={touchMode} onClick={toggleTouchMode} className="h-9 rounded-lg border-[#665442] bg-transparent text-xs text-[#fffaf3] hover:bg-[#30241d] hover:text-white">{touchMode ? "Ocultar toque" : "Usar toque"}</Button><Button variant="outline" onClick={() => setLocation("/painel-pedidos")} className="h-9 rounded-lg border-[#665442] bg-transparent text-xs text-[#fffaf3] hover:bg-[#30241d] hover:text-white">Painel de pedidos</Button><Button variant="outline" onClick={logout} className="h-9 rounded-lg border-[#665442] bg-transparent px-3 text-xs text-[#fffaf3] hover:bg-[#30241d] hover:text-white"><LogOut className="h-3.5 w-3.5" /><span className="sr-only">Sair</span></Button></div></div></header>
    <main className="px-4 pb-28 pt-6 sm:px-6">
      {locked ? <LockedFeatureFullPage requiredPlanName={locked.requiredPlanName} featureId="kitchen" /> : <>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="font-display text-3xl font-bold">Fila da cozinha <span className="font-sans text-base font-normal text-muted-foreground">do mais antigo para o mais novo</span></h1>{snapshot.data ? <KitchenIndicators queue={queue} /> : null}</div>
        <CancelledOrdersNotice orders={cancellations.filter(order => !dismissedIds.includes(order.id))} onDismiss={orderId => setDismissedIds(current => [...current, orderId])} />
        {snapshot.data && snapshot.error ? <QueueRefreshError error={snapshot.error} updatedAt={snapshot.updatedAt} /> : null}
        {!snapshot.data ? <QueueUnavailable subject="a fila" error={snapshot.error} isOffline={snapshot.isOffline} />
          : queue.length ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{queue.map(order => <KitchenCard key={order.id} order={order} isNew={newOrderIds.has(order.id)} onReady={touchMode ? ready.markOrder : undefined} />)}</div>
          : <div className="rounded-3xl border border-dashed border-[#d9cdbc] bg-[#fffdfa] p-12 text-center"><ShoppingBag className="mx-auto h-9 w-9 text-[#b89e7a]" /><h2 className="mt-4 font-display text-2xl font-bold">Nenhum pedido na fila agora.</h2><p className="mt-2 text-sm text-muted-foreground">Assim que um pedido for aceito, ele aparece aqui.</p></div>}
        <KitchenKeypadBar typed={typed} queue={queue} feedback={ready.feedback} onUndo={touchMode ? ready.undoLast : undefined} />
      </>}
    </main>
  </div>;
}
