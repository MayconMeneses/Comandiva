import { SharedEmailCheckbox } from "@/components/TecnocelReleaseEmail";
import { Button } from "@/components/ui/Button";
import { copyToClipboard } from "@/lib/clipboard";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

/**
 * Loja do Tecnocel: no lugar de "Rotacionar API key", reenvia o cadastro à instância (chave nova nos dois lados; se o
 * administrador da loja nunca entrou, ele ganha senha temporária nova). Só conta owner (o servidor confere).
 */
export function TecnocelResend({ restaurantId, onDone }: { restaurantId: number; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [allowSharedEmail, setAllowSharedEmail] = useState(false);
  const resend = trpc.masterPanel.tecnocelStores.resend.useMutation({ onSuccess: onDone });

  return (
    <div className="mt-3 rounded-lg border border-border bg-paper p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Cadastro no Tecnocel</p>
      <p className="mt-1 text-xs text-ink-soft">
        Reenviar gera uma chave nova para a loja e a entrega ao Tecnocel. A loja não é duplicada. Se o administrador
        ainda não entrou nenhuma vez, ele recebe uma senha temporária nova.
      </p>
      {resend.data ? <TemporaryPasswordBox password={resend.data.temporaryPassword} onClose={() => resend.reset()} /> : null}
      {!resend.data ? <SharedEmailCheckbox checked={allowSharedEmail} onChange={setAllowSharedEmail} /> : null}
      {!resend.data && !confirming ? <Button variant="outline" className="mt-2" onClick={() => setConfirming(true)}>Reenviar cadastro</Button> : null}
      {confirming ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink">A chave atual da loja deixa de valer. Continuar?</span>
          <Button disabled={resend.isPending} onClick={() => resend.mutate({ restaurantId, allowSharedEmail }, { onSettled: () => setConfirming(false) })}>
            {resend.isPending ? "Reenviando…" : "Sim, reenviar"}
          </Button>
          <Button variant="ghost" disabled={resend.isPending} onClick={() => setConfirming(false)}>Cancelar</Button>
        </div>
      ) : null}
      {resend.error ? <p className="mt-2 text-xs text-red-700">{resend.error.message}</p> : null}
    </div>
  );
}

/** Senha temporária do administrador da loja: mostrada uma vez, nunca guardada pelo Master. */
export function TemporaryPasswordBox({ password, onClose }: { password: string | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!password) {
    return (
      <div className="mt-2 rounded-lg border border-border bg-paper-raised p-3 text-xs text-ink-soft">
        Feito. O administrador já entrou antes, então a senha dele não mudou.
        <Button variant="ghost" className="ml-2" onClick={onClose}>Fechar</Button>
      </div>
    );
  }
  return (
    <div className="mt-2 rounded-lg border border-amber-500 bg-amber-50 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Senha temporária do administrador: copie agora, ela não será mostrada de novo</p>
      <p className="mt-2 break-all rounded-md bg-white px-3 py-2 font-mono text-sm text-ink">{password}</p>
      <p className="mt-1 text-xs text-amber-900">No primeiro acesso o Tecnocel pede uma senha nova e o cadastro da verificação em duas etapas.</p>
      <div className="mt-2 flex gap-2">
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await copyToClipboard(password);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? "Copiado!" : "Copiar senha"}
        </Button>
        <Button onClick={onClose}>Fechar</Button>
      </div>
    </div>
  );
}
