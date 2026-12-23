import { CancelledOrdersNotice } from "@/components/CancelledOrdersNotice";
import { SoundToggle } from "@/components/SoundToggle";
import { KitchenCard, type KitchenOrder } from "@/components/kitchen/KitchenCard";
import { KitchenIndicators } from "@/components/kitchen/KitchenIndicators";
import { KitchenKeypadBar } from "@/components/kitchen/KitchenKeypadBar";
import { TvMessage } from "@/components/kitchen/tv/TvPairing";
import { Button } from "@/components/ui/button";
import { useKitchenKeypad } from "@/hooks/useKitchenKeypad";
import { useKitchenReady, type KitchenReadyChannel } from "@/hooks/useKitchenReady";
import { useNewIdAlert } from "@/hooks/useNewIdAlert";
import { useTvPages } from "@/hooks/useTvPages";
import { playCancelledSound, playNewOrderSound } from "@/lib/alertSound";
import { trpc } from "@/lib/trpc";
import { useEffect, useState } from "react";

const POLL_MS = 10_000;

/** A TV fala com o servidor pela identidade do aparelho, nunca por uma conta de funcionário. */
const deviceChannel: KitchenReadyChannel = {
  useMarkReady: options => trpc.kitchenDevice.markReady.useMutation(options),
  useUndoReady: options => trpc.kitchenDevice.undoReady.useMutation(options),
  useRefresh: () => { const utils = trpc.useUtils(); return () => void utils.kitchenDevice.queue.invalidate(); },
  origin: () => ({}),
};

function OfflineBand({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(timer); }, []);
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  return <p role="alert" className="bg-[#a3261b] px-6 py-3 text-xl font-bold text-white">Sem conexão. Estes pedidos são de {minutes < 1 ? "menos de 1 minuto" : `${minutes} min`} atrás. Tentando de novo…</p>;
}

/** Fila da TV autorizada: ocupa a tela inteira, sem rolagem e sem nada administrativo. */
export function TvQueue({ deviceName, unreachable, onUnauthorized, enterFullscreen }: { deviceName: string; unreachable: boolean; onUnauthorized: () => void; enterFullscreen?: () => void }) {
  const snapshot = trpc.kitchenDevice.queue.useQuery(undefined, { refetchInterval: POLL_MS, refetchIntervalInBackground: true, refetchOnReconnect: "always", networkMode: "always", retry: false, staleTime: 0, gcTime: 0 });
  const code = snapshot.error?.data?.code;
  const closed = code === "PRECONDITION_FAILED" || code === "FORBIDDEN";
  const { errorUpdatedAt } = snapshot;
  useEffect(() => { if (code === "UNAUTHORIZED") onUnauthorized(); }, [code, errorUpdatedAt, onUnauthorized]);

  const queue: KitchenOrder[] = snapshot.data?.orders ?? [];
  const cancellations = snapshot.data?.recentCancellations ?? [];
  const live = snapshot.isSuccess;
  const newOrderIds = useNewIdAlert(live ? queue.map(order => order.id) : undefined, playNewOrderSound);
  useNewIdAlert(live ? cancellations.map(order => order.id) : undefined, playCancelledSound);
  const ready = useKitchenReady(queue, deviceChannel);
  // Não depende de carregamento nem de queda de rede: mudar `enabled` apagaria o número que a pessoa está digitando.
  const typed = useKitchenKeypad({ enabled: !closed, onSubmit: ready.markNumber, onUndo: ready.undoLast });
  const pages = useTvPages(`${queue.map(order => order.id).join()}|${cancellations.length}`);

  if (closed) return <TvMessage title="TV da cozinha não liberada"><p className="mt-4 text-2xl">{snapshot.error?.message} Fale com o responsável. Esta tela volta sozinha quando a TV for liberada.</p></TvMessage>;

  return <div className="flex h-screen flex-col overflow-hidden bg-background">
    {(snapshot.isError || unreachable) && snapshot.dataUpdatedAt ? <OfflineBand since={snapshot.dataUpdatedAt} /> : null}
    <header className="flex flex-wrap items-center justify-between gap-3 bg-[#17120e] px-6 py-2 text-[#fffaf3]">
      <h1 className="font-display text-2xl font-bold">{deviceName || "Cozinha"}</h1>
      <div className="flex items-center gap-2">{enterFullscreen && <Button variant="outline" onClick={enterFullscreen} className="h-9 rounded-lg border-[#665442] bg-transparent text-xs text-[#fffaf3] hover:bg-[#30241d] hover:text-white">Tela cheia</Button>}<SoundToggle /></div>
    </header>
    <main className="flex min-h-0 flex-1 flex-col px-6 pb-20 pt-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <KitchenIndicators queue={queue} />
        {pages.pages > 1 && <p className="text-lg font-semibold">Página {pages.page + 1} de {pages.pages} · {pages.hidden} fora da tela · setas ◀ ▶ trocam</p>}
      </div>
      <CancelledOrdersNotice orders={cancellations} />
      {queue.length ? <div ref={pages.containerRef} className="min-h-0 flex-1 overflow-hidden [column-fill:auto] [column-gap:1rem] [column-width:22rem]">
        {queue.map(order => <div key={order.id} className="break-inside-avoid pb-4"><KitchenCard order={order} isNew={newOrderIds.has(order.id)} /></div>)}
      </div>
        : <div className="grid flex-1 place-items-center text-center"><p className="font-display text-4xl font-bold">{snapshot.isSuccess ? "Nenhum pedido na fila agora." : snapshot.isError ? "Não foi possível carregar a fila. Tentando de novo…" : "Carregando a fila…"}</p></div>}
    </main>
    <KitchenKeypadBar typed={typed} queue={queue} feedback={ready.feedback} />
  </div>;
}
