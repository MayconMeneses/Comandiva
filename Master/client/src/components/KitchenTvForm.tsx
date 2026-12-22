import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { trpc } from "@/lib/trpc";
import { JUSTIFICATION_MAX, JUSTIFICATION_MIN, KITCHEN_MODES, KITCHEN_MODE_LABEL, type KitchenMode } from "@shared/kitchenTv";
import { useState } from "react";

const ACTION_LABEL: Record<string, string> = {
  "kitchen_tv.authorized": "TV autorizada",
  "kitchen_tv.exception_granted": "Exceção concedida",
  "kitchen_tv.revoked": "Autorização retirada",
  "kitchen_tv.mode_changed": "Modalidade alterada",
  "kitchen_tv.updated": "Dados atualizados",
};
const MODE_HINT: Record<KitchenMode, string> = {
  PRINT: "O comprovante sai ao aceitar o pedido.",
  TV: "O comprovante deixa de sair ao aceitar. A cozinha trabalha só pela tela.",
  BOTH: "O comprovante sai ao aceitar e a cozinha também usa a TV.",
};

function historyText(entry: { action: string; afterJson: string | null }): string {
  const label = ACTION_LABEL[entry.action] ?? entry.action;
  const mode = entry.afterJson ? (JSON.parse(entry.afterJson) as { mode?: KitchenMode }).mode : undefined;
  return mode && entry.action !== "kitchen_tv.revoked" ? `${label} (${KITCHEN_MODE_LABEL[mode]})` : label;
}

type Panel = { settings: { tvAuthorized: boolean; justification: string | null; mode: KitchenMode }; planEligible: boolean; effective: { allowed: boolean; mode: KitchenMode } };

function Form({ restaurantId, panel, onSaved }: { restaurantId: number; panel: Panel; onSaved: (message: string) => void }) {
  const { settings, planEligible } = panel;
  const [authorized, setAuthorized] = useState(settings.tvAuthorized);
  const [mode, setMode] = useState<KitchenMode>(settings.mode);
  const [justification, setJustification] = useState(settings.justification ?? "");
  const [confirming, setConfirming] = useState(false);
  const save = trpc.masterPanel.kitchenTv.update.useMutation({
    onSuccess: result => {
      setConfirming(false);
      onSaved(!result.changed ? "Nada mudou." : result.synced ? "Salvo e enviado ao restaurante." : "Salvo. O restaurante recebe a mudança na próxima sincronização.");
    },
    onError: () => setConfirming(false),
  });

  // Primeira autorização: sugere as duas, para não salvar a TV autorizada e continuar em "só impressora" sem notar.
  const toggleAuthorized = (checked: boolean) => {
    setAuthorized(checked);
    if (checked && !settings.tvAuthorized && mode === "PRINT") setMode("BOTH");
  };
  const needsJustification = authorized && !planEligible;
  const missingJustification = needsJustification && justification.trim().length < JUSTIFICATION_MIN;
  const dirty = authorized !== settings.tvAuthorized || (authorized && (mode !== settings.mode || (needsJustification && justification.trim() !== (settings.justification ?? ""))));
  const description = authorized
    ? `${KITCHEN_MODE_LABEL[mode]}: ${MODE_HINT[mode]} Pedidos já aceitos não são reimpressos sozinhos.`
    : `A cozinha volta a "${KITCHEN_MODE_LABEL.PRINT}": ${MODE_HINT.PRINT} Pedidos já aceitos não são reimpressos sozinhos; se precisar do papel, reimprima no painel do restaurante.${planEligible ? "" : " O restaurante também perde o painel e a tela da cozinha, que vinham da exceção."}`;

  return (
    <form className="mt-3 space-y-3" onSubmit={event => { event.preventDefault(); if (dirty && !missingJustification) setConfirming(true); }}>
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" className="h-4 w-4" checked={authorized} onChange={event => toggleAuthorized(event.target.checked)} />
        Autorizar a TV neste restaurante
      </label>
      {authorized ? (
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-semibold text-ink-soft">Modalidade</legend>
          {KITCHEN_MODES.map(option => (
            <label key={option} className="flex items-start gap-2">
              <input type="radio" name="kitchen-mode" className="mt-0.5 h-4 w-4" value={option} checked={mode === option} onChange={() => setMode(option)} />
              <span><strong>{KITCHEN_MODE_LABEL[option]}</strong> <span className="block text-xs text-ink-soft">{MODE_HINT[option]}</span></span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {needsJustification ? (
        <div>
          <label className="text-xs font-semibold text-ink-soft" htmlFor="kitchen-justification">Justificativa da exceção (obrigatória)</label>
          <textarea id="kitchen-justification" rows={2} maxLength={JUSTIFICATION_MAX} value={justification} onChange={event => setJustification(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-paper p-2 text-sm" />
          <p className="text-xs text-ink-soft">O plano não inclui a cozinha. A exceção libera também o painel do atendente e a tela da cozinha. O plano e o valor não mudam.</p>
          {missingJustification && justification.trim() ? <p className="text-xs text-red-700">Escreva pelo menos {JUSTIFICATION_MIN} letras.</p> : null}
        </div>
      ) : null}
      <Button type="submit" disabled={!dirty || missingJustification || save.isPending}>Salvar cozinha</Button>
      {save.error ? <p className="text-xs text-red-700" role="alert">{save.error.message}</p> : null}
      <ConfirmDialog
        open={confirming}
        title={authorized ? "Mudar a cozinha deste restaurante?" : "Retirar a autorização da TV?"}
        description={description}
        confirmLabel={authorized ? "Salvar" : "Retirar autorização"}
        danger={!authorized}
        pending={save.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => save.mutate(authorized ? { restaurantId, authorized: true, mode, ...(needsJustification ? { justification: justification.trim() } : {}) } : { restaurantId, authorized: false })}
      />
    </form>
  );
}

/** Cartão "Cozinha" do restaurante: autoriza a TV, escolhe a modalidade e mostra o histórico. */
export function KitchenTvForm({ restaurantId, onChanged }: { restaurantId: number; onChanged: () => void }) {
  const query = trpc.masterPanel.kitchenTv.get.useQuery({ restaurantId });
  const [message, setMessage] = useState("");
  const data = query.data;

  return (
    <section className="rounded-lg border border-border bg-paper p-3" aria-labelledby="kitchen-tv-title">
      <h2 id="kitchen-tv-title" className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Cozinha: impressora e TV</h2>
      {query.isLoading ? <p className="mt-2 text-xs text-ink-soft">Carregando…</p> : null}
      {query.error ? <p className="mt-2 text-xs text-red-700" role="alert">{query.error.message}</p> : null}
      {data ? (
        <>
          <p className="mt-1 text-xs text-ink-soft">
            Em vigor: <strong>{KITCHEN_MODE_LABEL[data.effective.mode]}</strong>.{" "}
            {data.planEligible ? "O plano inclui a cozinha." : "O plano não inclui a cozinha: a TV só é liberada por exceção."}
            {data.settings.tvAuthorized && !data.effective.allowed ? " A TV está autorizada, mas não vale agora: confira a assinatura e o plano." : ""}
          </p>
          <Form
            key={JSON.stringify([data.settings, data.planEligible])}
            restaurantId={restaurantId}
            panel={data}
            onSaved={text => { setMessage(text); onChanged(); }}
          />
          {message ? <p className="mt-2 text-xs text-emerald-700" role="status">{message}</p> : null}
          {data.history.length ? (
            <ul className="mt-3 space-y-1 border-t border-border pt-2 text-xs text-ink-soft" aria-label="Histórico da cozinha">
              {data.history.map(entry => <li key={entry.id}>{new Date(entry.createdAt).toLocaleString("pt-BR")} · {entry.actorLabel} · {historyText(entry)}</li>)}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
