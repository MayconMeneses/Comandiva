import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

/** Dono com mais de uma loja: libera, só para esta loja, um e-mail de login já usado em outra (só owner). */
export function TecnocelReleaseEmail({ restaurantId }: { restaurantId: number }) {
  const [email, setEmail] = useState("");
  const release = trpc.masterPanel.tecnocelStores.releaseEmail.useMutation({ onSuccess: () => setEmail("") });

  return (
    <form
      className="mt-3 rounded-lg border border-border bg-paper p-3"
      onSubmit={event => {
        event.preventDefault();
        release.mutate({ restaurantId, email: email.trim() });
      }}
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Mesmo e-mail em outra loja</p>
      <p className="mt-1 text-xs text-ink-soft">
        O Tecnocel não aceita um e-mail de login que já existe em outra loja. Se as lojas são do mesmo dono, libere o
        e-mail aqui e depois cadastre o usuário nesta loja. Cada loja continua com senha e dados separados.
      </p>
      <label htmlFor="release-email" className="mt-2 block text-xs font-medium text-ink-soft">E-mail a liberar para esta loja</label>
      <div className="mt-1 flex flex-wrap gap-2">
        <Input id="release-email" type="email" required className="min-w-0 flex-1" value={email} onChange={event => setEmail(event.target.value)} placeholder="dono@loja.com" />
        <Button variant="outline" type="submit" disabled={release.isPending || !email.includes("@")}>{release.isPending ? "Liberando…" : "Liberar e-mail"}</Button>
      </div>
      {release.data ? <p role="status" className="mt-2 text-xs font-medium text-emerald-700">{release.data.email} liberado para esta loja.</p> : null}
      {release.error ? <p role="alert" className="mt-2 text-xs text-red-700">{release.error.message}</p> : null}
    </form>
  );
}

/** Caixa de marcar do cadastro e do reenvio, com o mesmo sentido da liberação acima. */
export function SharedEmailCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="mt-2 flex items-start gap-2 text-xs text-ink">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={event => onChange(event.target.checked)} />
      O dono já tem outra loja: liberar o mesmo e-mail de login nesta
    </label>
  );
}
