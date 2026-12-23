import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { trpc } from "@/lib/trpc";
import { DEVICE_NAME_MAX, DEVICE_SITUATION_LABEL, DEVICE_STATION_MAX, deviceSituation } from "@shared/kitchenDevices";
import type { inferRouterOutputs } from "@trpc/server";
import { useState } from "react";
import type { AppRouter } from "../../../../server/routers";

type Device = inferRouterOutputs<AppRouter>["masterPanel"]["kitchenDevices"]["list"][number];
type Dialog = { type: "rename" | "revoke" | "unlink"; device: Device };

const SITUATION_TONE = { active: "active", inactive: "past_due", never: "trial", revoked: "suspended" } as const;
const when = (value: number | null) => value ? new Date(value).toLocaleString("pt-BR") : "nunca";

const DIALOG_TEXT = {
  rename: { title: "Renomear aparelho", description: "O nome aparece no topo da TV (em alguns minutos) e no registro dos pedidos que ela marcar.", confirm: "Salvar" },
  revoke: { title: "Revogar o acesso deste aparelho?", description: "A TV para de ver os pedidos em até 30 segundos e volta para a tela do código. Ela continua na lista como revogada.", confirm: "Revogar acesso" },
  unlink: { title: "Desvincular este aparelho?", description: "O acesso é retirado e ele sai da lista. O histórico continua na auditoria. Para usar de novo, será preciso outro código.", confirm: "Desvincular" },
} as const;

function DeviceDialog({ dialog, onClose, onDone }: { dialog: Dialog; onClose: () => void; onDone: (message: string) => void }) {
  const { type, device } = dialog;
  const [name, setName] = useState(device.name);
  const [station, setStation] = useState(device.station ?? "");
  const rename = trpc.masterPanel.kitchenDevices.rename.useMutation({ onSuccess: () => onDone("Nome salvo.") });
  const revoke = trpc.masterPanel.kitchenDevices.revoke.useMutation({ onSuccess: () => onDone("Acesso revogado.") });
  const unlink = trpc.masterPanel.kitchenDevices.unlink.useMutation({ onSuccess: () => onDone("Aparelho desvinculado.") });
  const mutation = { rename, revoke, unlink }[type];
  const confirm = () => {
    if (type === "rename") rename.mutate({ deviceId: device.id, name: name.trim(), station: station.trim() });
    else if (type === "revoke") revoke.mutate({ deviceId: device.id });
    else unlink.mutate({ deviceId: device.id });
  };
  const text = DIALOG_TEXT[type];
  return (
    <ConfirmDialog open title={text.title} description={text.description} confirmLabel={text.confirm} danger={type !== "rename"} pending={mutation.isPending} confirmDisabled={type === "rename" && name.trim().length < 2} onCancel={onClose} onConfirm={confirm}>
      <div className="mt-3 space-y-3 text-sm">
        {type === "rename" ? (
          <>
            <label className="block text-xs font-semibold text-ink-soft">Nome do aparelho<Input value={name} onChange={event => setName(event.target.value)} maxLength={DEVICE_NAME_MAX} className="mt-1" /></label>
            <label className="block text-xs font-semibold text-ink-soft">Estação (opcional)<Input value={station} onChange={event => setStation(event.target.value)} maxLength={DEVICE_STATION_MAX} className="mt-1" /></label>
          </>
        ) : <p><strong>{device.name}</strong>, {device.restaurantName}</p>}
        {mutation.error ? <p className="text-xs text-red-700" role="alert">{mutation.error.message}</p> : null}
      </div>
    </ConfirmDialog>
  );
}

/** Lista de aparelhos com situação, detalhes técnicos e ações. */
export function DeviceList({ devices, now, showRestaurant, onChanged }: { devices: Device[]; now: number; showRestaurant: boolean; onChanged: (message: string) => void }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  if (!devices.length) return <p className="text-sm text-ink-soft">Nenhum aparelho vinculado.</p>;
  return (
    <>
      <ul className="divide-y divide-border">
        {devices.map(device => {
          const situation = deviceSituation(device, now);
          return (
            <li key={device.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2"><strong className="break-words text-ink">{device.name}</strong>{device.station ? <span className="text-ink-soft">{device.station}</span> : null}<Badge status={SITUATION_TONE[situation]}>{DEVICE_SITUATION_LABEL[situation]}</Badge></p>
                {showRestaurant ? <p className="text-ink">{device.restaurantName}</p> : null}
                <p className="text-xs text-ink-soft">Último sinal: {when(device.lastSeenAt)}</p>
                <details className="mt-1 text-xs text-ink-soft">
                  <summary className="cursor-pointer">Detalhes</summary>
                  <p className="mt-1">Identificação: aparelho nº {device.id}</p>
                  <p>Vinculado em: {when(device.pairedAt)}</p>
                  {device.revokedAt ? <p>Revogado em: {when(device.revokedAt)}</p> : null}
                  <p className="break-words">Navegador: {device.deviceInfo ?? "não informado"}</p>
                </details>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setDialog({ type: "rename", device })}>Renomear</Button>
                {device.revokedAt ? null : <Button variant="outline" onClick={() => setDialog({ type: "revoke", device })}>Revogar</Button>}
                <Button variant="ghost" onClick={() => setDialog({ type: "unlink", device })}>Desvincular</Button>
              </div>
            </li>
          );
        })}
      </ul>
      {dialog ? <DeviceDialog key={`${dialog.type}-${dialog.device.id}`} dialog={dialog} onClose={() => setDialog(null)} onDone={message => { setDialog(null); onChanged(message); }} /> : null}
    </>
  );
}
