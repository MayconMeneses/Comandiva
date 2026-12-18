import { PanelLayout } from "@/components/PanelLayout";
import { Button } from "@/components/ui/Button";
import { trpc } from "@/lib/trpc";

type Status = "up" | "slow" | "down" | "no_url";

const STATUS_VIEW: Record<Status, { label: string; badge: string; dot: string }> = {
  down: { label: "Fora do ar", badge: "bg-red-50 text-red-800 border-red-300", dot: "bg-red-600" },
  slow: { label: "Lento", badge: "bg-amber-50 text-amber-900 border-amber-300", dot: "bg-amber-600" },
  no_url: { label: "Sem endereço", badge: "bg-slate-100 text-slate-800 border-slate-300", dot: "bg-slate-500" },
  up: { label: "No ar", badge: "bg-emerald-50 text-emerald-800 border-emerald-300", dot: "bg-emerald-600" },
};

function formatTime(ms: number | null): string {
  return ms === null ? "—" : new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "medium" });
}

function formatDuration(since: number | null): string {
  if (since === null) return "—";
  const minutes = Math.max(1, Math.round((Date.now() - since) / 60000));
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `há ${hours} h ${minutes % 60} min` : `há ${Math.floor(hours / 24)} d`;
}

function StatusBadge({ status }: { status: Status }) {
  const view = STATUS_VIEW[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${view.badge}`}>
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${view.dot}`} />
      {view.label}
    </span>
  );
}

export default function Saude() {
  const utils = trpc.masterPanel.health.list.useQuery(undefined, { refetchInterval: 60_000 });
  const trpcUtils = trpc.useUtils();
  const checkNow = trpc.masterPanel.health.checkNow.useMutation({
    onSuccess: data => trpcUtils.masterPanel.health.list.setData(undefined, data),
  });
  const items = utils.data?.items ?? [];
  const problems = items.filter(item => item.status === "down" || item.status === "slow").length;
  const counts = (status: Status) => items.filter(item => item.status === status).length;

  return (
    <PanelLayout>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Saúde dos restaurantes</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Verificação automática a cada 5 minutos do endereço de cada restaurante ativo. Só metadados técnicos (resposta e versão), nenhum dado do restaurante.
          </p>
        </div>
        <Button onClick={() => checkNow.mutate()} disabled={checkNow.isPending}>
          {checkNow.isPending ? "Verificando…" : "Verificar agora"}
        </Button>
      </div>

      {checkNow.error ? (
        <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {checkNow.error.message}
        </p>
      ) : null}

      <p className="mt-4 text-sm text-ink" role="status">
        {utils.isLoading
          ? "Carregando…"
          : utils.data?.lastRunAt == null
            ? "Nenhuma verificação concluída ainda. Use “Verificar agora”."
            : problems === 0
              ? "Tudo certo: nenhum restaurante com problema."
              : `${problems} restaurante(s) com problema. Os problemas aparecem primeiro.`}
      </p>
      {utils.data?.lastRunAt != null ? (
        <p className="mt-1 text-xs text-ink-soft">
          Última rodada: {formatTime(utils.data.lastRunAt)} · No ar: {counts("up")} · Lentos: {counts("slow")} · Fora: {counts("down")} · Sem endereço: {counts("no_url")}
        </p>
      ) : null}
      {utils.error ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          Não foi possível carregar a saúde: {utils.error.message}
        </p>
      ) : null}

      <div className="mt-4 overflow-x-auto rounded-xl border border-border bg-paper-raised">
        <table className="w-full min-w-[760px] text-left text-sm">
          <caption className="sr-only">Saúde dos restaurantes ativos, problemas primeiro</caption>
          <thead className="border-b border-border text-xs uppercase tracking-wide text-ink-soft">
            <tr>
              <th scope="col" className="px-3 py-2">Restaurante</th>
              <th scope="col" className="px-3 py-2">Situação</th>
              <th scope="col" className="px-3 py-2">Resposta</th>
              <th scope="col" className="px-3 py-2">Versão</th>
              <th scope="col" className="px-3 py-2">Fora desde</th>
              <th scope="col" className="px-3 py-2">Última verificação</th>
              <th scope="col" className="px-3 py-2">Último backup</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-ink-soft">
                  Nenhum restaurante ativo verificado.
                </td>
              </tr>
            ) : (
              items.map(item => (
                <tr key={item.restaurantId} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2 font-medium text-ink">{item.name}</th>
                  <td className="px-3 py-2"><StatusBadge status={item.status} /></td>
                  <td className="px-3 py-2 text-ink">{item.responseMs === null ? "—" : `${item.responseMs} ms`}</td>
                  <td className="px-3 py-2 font-mono text-xs text-ink">
                    {item.version ? `v${item.version}` : "—"}
                    {item.commit && item.commit !== "unknown" ? ` · ${item.commit}` : ""}
                  </td>
                  <td className="px-3 py-2 text-ink">{formatDuration(item.downSince)}</td>
                  <td className="px-3 py-2 text-ink">{formatTime(item.lastCheckAt)}</td>
                  <td className="px-3 py-2 text-ink-soft">Ainda não informado</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-ink-soft">
        Último backup: ainda não informado. A leitura do backup de cada restaurante fica para a próxima fase deste painel.
      </p>
    </PanelLayout>
  );
}
