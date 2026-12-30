type LoadableQuery = { status: "pending" | "error" | "success"; fetchStatus: "fetching" | "paused" | "idle"; error: unknown };

/**
 * Sem internet, o React Query pausa a consulta: ela não está "carregando" nem
 * com erro, e só tem lista vazia. Sem distinguir isso, o site dizia "Estamos
 * fechados" para quem estava apenas sem conexão.
 */
export function queryLoadState(...queries: LoadableQuery[]): "loading" | "offline" | "error" | "ready" {
  const pending = queries.filter(query => query.status === "pending");
  if (pending.some(query => query.fetchStatus === "paused")) return "offline";
  if (pending.length) return "loading";
  return queries.some(query => query.error) ? "error" : "ready";
}
