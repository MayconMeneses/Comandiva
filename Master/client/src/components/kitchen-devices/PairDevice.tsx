import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { trpc } from "@/lib/trpc";
import { DEVICE_NAME_MAX, DEVICE_STATION_MAX, formatPairingCode, isPairingCode, normalizePairingCode } from "@shared/kitchenDevices";
import { useState } from "react";

/** Restaurante escolhido numa lista; na página do próprio restaurante ele já vem definido. */
function RestaurantPicker({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const list = trpc.masterPanel.restaurants.list.useQuery({ systemKey: "comandiva", page: 1, pageSize: 200 });
  return (
    <label className="block text-xs font-semibold text-ink-soft">
      Restaurante
      <select value={value ?? ""} onChange={event => onChange(Number(event.target.value) || null)} className="mt-1 h-9 w-full rounded-lg border border-border bg-paper-raised px-3 text-sm font-normal text-ink">
        <option value="">Escolha o restaurante</option>
        {list.data?.restaurants.map(restaurant => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}
      </select>
      {list.error ? <span className="mt-1 block text-red-700" role="alert">{list.error.message}</span> : null}
    </label>
  );
}

/** Vincula uma TV: código, conferência dos dados e confirmação. */
export function PairDevice({ restaurantId: fixedId, onDone }: { restaurantId?: number; onDone: (message: string) => void }) {
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [name, setName] = useState("");
  const [station, setStation] = useState("");
  const restaurantId = fixedId ?? pickedId;
  const code = normalizePairingCode(typed);

  const lookup = trpc.masterPanel.kitchenDevices.lookup.useMutation();
  const close = () => { lookup.reset(); setTyped(""); setName(""); setStation(""); };
  const approve = trpc.masterPanel.kitchenDevices.approve.useMutation({ onSuccess: () => { close(); onDone("Aparelho vinculado. A TV abre a cozinha em alguns segundos."); } });
  const reject = trpc.masterPanel.kitchenDevices.reject.useMutation({ onSuccess: () => { close(); onDone("Pedido recusado."); } });
  const found = lookup.data;
  const error = approve.error ?? reject.error;

  return (
    <>
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (restaurantId && isPairingCode(code)) { approve.reset(); reject.reset(); lookup.mutate({ restaurantId, code }); } }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {fixedId ? null : <RestaurantPicker value={pickedId} onChange={setPickedId} />}
        <label className="block text-xs font-semibold text-ink-soft">
          Código que aparece na TV
          <Input value={typed} onChange={event => setTyped(event.target.value)} maxLength={12} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCD-2345" className="mt-1 font-mono uppercase tracking-widest" />
        </label>
      </div>
      <Button type="submit" disabled={!restaurantId || !isPairingCode(code) || lookup.isPending}>{lookup.isPending ? "Conferindo…" : "Conferir código"}</Button>
      {lookup.error ? <p className="text-xs text-red-700" role="alert">{lookup.error.message}</p> : null}
    </form>

      <ConfirmDialog
        open={Boolean(found)}
        title="Vincular este aparelho?"
        description={found ? `O aparelho vai ver e marcar como prontos os pedidos da cozinha de ${found.restaurantName}.` : ""}
        confirmLabel="Vincular"
        pending={approve.isPending || reject.isPending}
        confirmDisabled={name.trim().length < 2}
        onCancel={close}
        onConfirm={() => { if (restaurantId) approve.mutate({ restaurantId, code, name: name.trim(), station: station.trim() }); }}
      >
        {found ? (
          <div className="mt-3 space-y-3 text-sm">
            <dl className="space-y-1 rounded-lg border border-border bg-paper p-3 text-xs">
              <div><dt className="inline text-ink-soft">Restaurante: </dt><dd className="inline font-semibold">{found.restaurantName}</dd></div>
              <div><dt className="inline text-ink-soft">Código: </dt><dd className="inline font-mono font-semibold">{formatPairingCode(code)}</dd></div>
              <div><dt className="inline text-ink-soft">Pedido às: </dt><dd className="inline">{new Date(found.createdAt).toLocaleTimeString("pt-BR")}, vale até {new Date(found.expiresAt).toLocaleTimeString("pt-BR")}</dd></div>
              <div><dt className="inline text-ink-soft">Navegador: </dt><dd className="inline break-words">{found.deviceInfo ?? "não informado"}</dd></div>
            </dl>
            <label className="block text-xs font-semibold text-ink-soft">Nome do aparelho<Input value={name} onChange={event => setName(event.target.value)} maxLength={DEVICE_NAME_MAX} placeholder="TV Cozinha Principal" className="mt-1" /></label>
            <label className="block text-xs font-semibold text-ink-soft">Estação (opcional)<Input value={station} onChange={event => setStation(event.target.value)} maxLength={DEVICE_STATION_MAX} placeholder="Chapa, Expedição…" className="mt-1" /></label>
            {error ? <p className="text-xs text-red-700" role="alert">{error.message}</p> : null}
            <Button variant="ghost" disabled={reject.isPending || approve.isPending} onClick={() => { if (restaurantId) reject.mutate({ restaurantId, code }); }}>Não reconheço este aparelho: recusar</Button>
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
