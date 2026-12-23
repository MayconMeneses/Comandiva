import { trpc } from "@/lib/trpc";
import { useState } from "react";
import { DeviceHistory } from "./DeviceHistory";
import { DeviceList } from "./DeviceList";
import { PairDevice } from "./PairDevice";

/** Aparelhos da cozinha: de um restaurante, ou de todos quando `restaurantId` não é informado. */
export function KitchenDevices({ restaurantId }: { restaurantId?: number }) {
  const utils = trpc.useUtils();
  const devices = trpc.masterPanel.kitchenDevices.list.useQuery({ restaurantId }, { refetchInterval: 30_000 });
  const [message, setMessage] = useState("");
  const changed = (text: string) => { setMessage(text); void utils.masterPanel.kitchenDevices.invalidate(); };
  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-border bg-paper p-3" aria-label="Vincular aparelho">
        <h2 className="mb-1 text-sm font-semibold text-ink">Vincular aparelho</h2>
        <p className="mb-3 text-xs text-ink-soft">Abra /cozinha/tv no endereço do restaurante, na TV, e digite aqui o código que ela mostrar.</p>
        <PairDevice restaurantId={restaurantId} onDone={changed} />
      </section>
      {message ? <p className="text-xs text-emerald-700" role="status">{message}</p> : null}
      <section aria-label="Aparelhos vinculados">
        {devices.isLoading ? <p className="text-xs text-ink-soft">Carregando…</p> : null}
        {devices.error ? <p className="text-xs text-red-700" role="alert">{devices.error.message}</p> : null}
        {devices.data ? <DeviceList devices={devices.data} now={devices.dataUpdatedAt} showRestaurant={!restaurantId} onChanged={changed} /> : null}
      </section>
      {restaurantId ? <DeviceHistory restaurantId={restaurantId} /> : null}
    </div>
  );
}
