import { RecoveryCodesPanel } from "@/components/RecoveryCodesPanel";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { copyToClipboard } from "@/lib/clipboard";
import { trpc } from "@/lib/trpc";
import { FormEvent, useState } from "react";

type Mode = "setup" | "regenerate" | "disable" | null;
type Setup = { setupToken: string; qrCodeDataUrl: string; manualKey: string };

const TITLES = { setup: "Cadastrar o aplicativo", regenerate: "Gerar novos códigos de recuperação", disable: "Desativar o código do aplicativo" };

/** Código do aplicativo (Google Authenticator, Microsoft Authenticator, Authy…): cadastrar, trocar de celular, códigos de recuperação e desativar. */
export function AppCodeSection() {
  const utils = trpc.useUtils();
  const status = trpc.masterPanel.appCode.status.useQuery();
  const [mode, setMode] = useState<Mode>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [firstCode, setFirstCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const refresh = () => Promise.all([utils.masterPanel.appCode.status.invalidate(), utils.masterPanel.auth.me.invalidate()]);
  function reset() {
    setMode(null); setPassword(""); setCode(""); setSetup(null); setFirstCode(""); setCopied(false);
    start.reset(); confirm.reset(); regenerate.reset(); disable.reset();
  }
  // Os códigos aparecem ANTES de atualizar o "quem sou eu": a tela não pode trocar enquanto eles não forem guardados.
  const showCodes = (codes: string[]) => { reset(); setRecoveryCodes(codes); };

  const start = trpc.masterPanel.appCode.startSetup.useMutation({ onSuccess: data => { setSetup(data); setPassword(""); setCode(""); } });
  const confirm = trpc.masterPanel.appCode.confirmSetup.useMutation({ onSuccess: data => showCodes(data.recoveryCodes) });
  const regenerate = trpc.masterPanel.appCode.regenerateRecoveryCodes.useMutation({ onSuccess: data => showCodes(data.recoveryCodes) });
  const disable = trpc.masterPanel.appCode.disable.useMutation({ onSuccess: async () => { reset(); await refresh(); } });

  const data = status.data;
  const enabled = Boolean(data?.enabled);
  const pending = start.isPending || regenerate.isPending || disable.isPending;
  const error = start.error?.message ?? regenerate.error?.message ?? disable.error?.message ?? null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === "setup") start.mutate({ password, code: enabled ? code : undefined });
    if (mode === "regenerate") regenerate.mutate({ password, code });
    if (mode === "disable") disable.mutate({ password, code });
  }

  return (
    <section className="mt-5 max-w-xl rounded-xl border border-border bg-paper-raised p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="font-semibold text-ink">Código do aplicativo (2 fatores)</h2>
        {data ? <Badge status={enabled ? "active" : "payment_pending"}>{enabled ? "Ativo" : "Não cadastrado"}</Badge> : null}
      </div>
      {data?.required && !enabled && !recoveryCodes ? (
        <p className="mt-3 rounded-lg bg-amber-50 p-2.5 text-sm text-amber-900">Este painel exige o código do aplicativo. Cadastre abaixo para usar as outras telas.</p>
      ) : null}

      {recoveryCodes ? (
        <div className="mt-3">
          <RecoveryCodesPanel codes={recoveryCodes} onDone={() => { setRecoveryCodes(null); void refresh(); }} />
        </div>
      ) : setup ? (
        <form onSubmit={event => { event.preventDefault(); confirm.mutate({ setupToken: setup.setupToken, code: firstCode }); }} className="mt-3 space-y-3 text-sm text-ink">
          <p>1. No celular, abra o aplicativo de códigos (Google Authenticator, Microsoft Authenticator ou outro) e escolha adicionar uma conta.</p>
          <p>2. Leia este QR code ou digite a chave.</p>
          <img src={setup.qrCodeDataUrl} alt="QR code para cadastrar o Painel Master no aplicativo" width={240} height={240} className="h-auto max-w-full rounded-lg border border-border bg-white" />
          <div className="rounded-lg border border-border bg-paper p-3">
            <p className="text-xs text-ink-soft">Chave para digitar no aplicativo (tipo: baseada em tempo)</p>
            <p className="mt-1 break-all font-mono tracking-wider">{setup.manualKey.match(/.{1,4}/g)?.join(" ")}</p>
            <Button type="button" variant="outline" className="mt-2" onClick={async () => setCopied(await copyToClipboard(setup.manualKey))}>{copied ? "Copiada!" : "Copiar chave"}</Button>
          </div>
          <div>
            <label htmlFor="app-first-code">3. Digite o código de 6 números que apareceu</label>
            <Input id="app-first-code" required autoComplete="one-time-code" inputMode="numeric" maxLength={6} minLength={6} placeholder="000000" value={firstCode} onChange={event => setFirstCode(event.target.value.replace(/\D/g, ""))} className="mt-1 w-40 tracking-widest" />
          </div>
          {confirm.error ? <p role="alert" className="text-red-600">{confirm.error.message}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={confirm.isPending}>{confirm.isPending ? "Conferindo…" : "Ativar"}</Button>
            <Button type="button" variant="ghost" onClick={reset}>Cancelar</Button>
          </div>
        </form>
      ) : mode ? (
        <form onSubmit={submit} className="mt-3 space-y-3">
          <p className="text-sm font-medium text-ink">{mode === "setup" && enabled ? "Trocar de celular" : TITLES[mode]}</p>
          <div>
            <label htmlFor="app-password" className="text-xs font-medium text-ink-soft">Senha atual</label>
            <Input id="app-password" type="password" required autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} className="mt-1" />
          </div>
          {enabled ? (
            <div>
              <label htmlFor="app-code" className="text-xs font-medium text-ink-soft">Código do aplicativo de hoje ou um código de recuperação</label>
              <Input id="app-code" required autoComplete="one-time-code" maxLength={16} value={code} onChange={event => setCode(event.target.value)} className="mt-1 tracking-widest" />
            </div>
          ) : null}
          {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" variant={mode === "disable" ? "danger" : "primary"} disabled={pending}>{pending ? "Aplicando…" : mode === "disable" ? "Desativar" : "Continuar"}</Button>
            <Button type="button" variant="ghost" onClick={reset}>Cancelar</Button>
          </div>
        </form>
      ) : (
        <div className="mt-3">
          <p className="text-sm text-ink-soft">
            {enabled
              ? `O login pede o código que muda a cada 30 segundos no seu celular. Códigos de recuperação restantes: ${data?.recoveryCodesRemaining ?? 0} de 10.`
              : "O login passa a pedir também um código de 6 números que muda a cada 30 segundos no aplicativo do seu celular."}
          </p>
          {data ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {enabled ? (
                <>
                  <Button variant="outline" onClick={() => setMode("setup")}>Trocar de celular</Button>
                  <Button variant="outline" onClick={() => setMode("regenerate")}>Novos códigos de recuperação</Button>
                  {!data.required ? <Button variant="outline" onClick={() => setMode("disable")}>Desativar</Button> : null}
                </>
              ) : (
                <Button onClick={() => setMode("setup")}>Cadastrar aplicativo</Button>
              )}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
