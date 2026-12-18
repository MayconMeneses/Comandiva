import { Button } from "@/components/ui/Button";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

const MODE_LABEL = { leitura: "só leitura", alteracao: "leitura e alteração" } as const;

/**
 * Sessões de Modo Suporte em andamento neste restaurante, com troca de modo e "Encerrar agora".
 * O restaurante confere a sessão (e o modo) com o Painel Master a cada ~15 s, então a mudança
 * vale em poucos segundos; cada alteração ainda é conferida pelo Master antes de acontecer.
 * Liberar alteração exige motivo (fica na auditoria e vai no aviso do Telegram); voltar a
 * "só leitura" não exige.
 */
export function ActiveSupportSessions({ restaurantId }: { restaurantId: number }) {
  const utils = trpc.useUtils();
  const sessions = trpc.masterPanel.support.listActive.useQuery(undefined, { refetchInterval: 10_000 });
  const endSession = trpc.masterPanel.support.end.useMutation({ onSuccess: () => utils.masterPanel.support.listActive.invalidate() });
  const [unlocking, setUnlocking] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const closeUnlock = () => { setUnlocking(null); setReason(""); };
  const setMode = trpc.masterPanel.support.setMode.useMutation({
    onSuccess: () => { closeUnlock(); void utils.masterPanel.support.listActive.invalidate(); },
  });
  const reasonLength = reason.replace(/\s+/g, " ").trim().length;

  const mine = (sessions.data ?? []).filter(session => session.restaurantId === restaurantId);
  if (!mine.length) return null;

  return (
    <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="text-xs font-semibold uppercase tracking-wide">Suporte em andamento</p>
      <ul className="mt-2 space-y-2">
        {mine.map(session => (
          <li key={session.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {session.adminEmail} · desde {session.usedAt ? new Date(session.usedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "—"} · até{" "}
                {new Date(session.expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · <strong>{MODE_LABEL[session.mode]}</strong>
              </span>
              <span className="flex flex-wrap gap-2">
                {session.mode === "alteracao" ? (
                  <Button variant="outline" disabled={setMode.isPending} onClick={() => setMode.mutate({ supportSessionId: session.id, mode: "leitura" })}>
                    Voltar para só leitura
                  </Button>
                ) : unlocking !== session.id ? (
                  <Button variant="outline" disabled={setMode.isPending} onClick={() => { setMode.reset(); setUnlocking(session.id); }}>
                    Liberar alteração
                  </Button>
                ) : null}
                <Button variant="danger" disabled={endSession.isPending} onClick={() => endSession.mutate({ supportSessionId: session.id })}>
                  {endSession.isPending ? "Encerrando…" : "Encerrar agora"}
                </Button>
              </span>
            </div>
            {unlocking === session.id && session.mode === "leitura" ? (
              <div className="mt-2 rounded-lg border border-amber-300 bg-white p-2">
                <label htmlFor={`unlock-reason-${session.id}`} className="text-xs font-medium">Motivo para liberar alteração *</label>
                <textarea
                  id={`unlock-reason-${session.id}`}
                  value={reason}
                  onChange={event => setReason(event.target.value)}
                  maxLength={400}
                  rows={2}
                  className="mt-1 w-full rounded-lg border border-border px-2 py-1.5 text-sm text-ink"
                />
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs">{reasonLength}/200 caracteres (mínimo 10)</span>
                  <span className="flex gap-2">
                    <Button variant="outline" disabled={setMode.isPending} onClick={closeUnlock}>Cancelar</Button>
                    <Button
                      disabled={setMode.isPending || reasonLength < 10 || reasonLength > 200}
                      onClick={() => setMode.mutate({ supportSessionId: session.id, mode: "alteracao", reason })}
                    >
                      {setMode.isPending ? "Liberando…" : "Liberar"}
                    </Button>
                  </span>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {endSession.error ? <p className="mt-2 text-xs text-red-700">{endSession.error.message}</p> : null}
      {setMode.error ? <p role="alert" className="mt-2 text-xs text-red-700">{setMode.error.message}</p> : null}
    </div>
  );
}
