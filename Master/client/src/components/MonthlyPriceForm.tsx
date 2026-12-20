import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { trpc } from "@/lib/trpc";
import { parseReais } from "@shared/reais";
import { useState } from "react";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

/**
 * Mensalidade desta loja do Tecnocel (D-84): substitui o preço do plano. Vazio volta ao preço do plano, menos quando o
 * plano não tem preço (plano base, valor escolhido no cadastro): aí o valor é obrigatório. Com cobrança automática
 * ativa, o servidor troca antes o valor da próxima cobrança no Mercado Pago. Zero (D-88) deixa a loja sem cobrança e
 * sem bloqueio; ao sair do zero, ela ganha 7 dias para pagar.
 */
export function MonthlyPriceForm({ restaurantId, currentCents, planCents, onDone }: { restaurantId: number; currentCents: number | null; planCents: number; onDone: () => void }) {
  const [texto, setTexto] = useState(currentCents == null ? "" : (currentCents / 100).toFixed(2).replace(".", ","));
  const salvar = trpc.masterPanel.billing.setMonthlyPrice.useMutation({ onSuccess: onDone });
  const centavos = texto.trim() === "" ? null : parseReais(texto);
  const exigeValor = planCents === 0;
  const invalido = (texto.trim() === "" && exigeValor) || (texto.trim() !== "" && centavos === null);

  return (
    <div className="rounded-lg border border-border bg-paper p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Mensalidade desta loja</p>
      <p className="mt-1 text-xs text-ink-soft">
        Hoje: <strong>{money(currentCents ?? planCents)}</strong>{currentCents == null ? " (preço do plano)" : currentCents === 0 ? " (sem cobrança)" : " (valor próprio)"}.{exigeValor ? "" : " Deixe vazio para voltar ao preço do plano."} Com 0,00 a loja fica sem cobrança e não é bloqueada.
      </p>
      <form
        className="mt-2 flex flex-wrap items-center gap-2"
        onSubmit={event => {
          event.preventDefault();
          if (!invalido) salvar.mutate({ restaurantId, monthlyPriceCents: centavos });
        }}
      >
        <label className="sr-only" htmlFor="mensalidade-loja">Valor da mensalidade (R$)</label>
        <Input id="mensalidade-loja" inputMode="decimal" placeholder="Ex.: 129,90" className="max-w-[10rem]" value={texto} onChange={event => setTexto(event.target.value)} />
        <Button type="submit" disabled={invalido || salvar.isPending}>{salvar.isPending ? "Salvando…" : "Salvar valor"}</Button>
      </form>
      {invalido ? <p className="mt-2 text-xs text-red-700">Informe o valor, como 129,90 (ou 0,00 para não cobrar).</p> : null}
      {salvar.error ? <p className="mt-2 text-xs text-red-700">{salvar.error.message}</p> : null}
      {salvar.data ? (
        <p className="mt-2 text-xs text-emerald-700">
          Valor salvo{salvar.data.gatewayUpdated ? " e atualizado no Mercado Pago" : ""}{salvar.data.gatewayCancelled ? "; a cobrança automática no Mercado Pago foi cancelada" : ""}
          {salvar.data.graceEndsAt ? `; a loja tem até ${new Date(salvar.data.graceEndsAt).toLocaleDateString("pt-BR")} para pagar` : ""}.
        </p>
      ) : null}
    </div>
  );
}
