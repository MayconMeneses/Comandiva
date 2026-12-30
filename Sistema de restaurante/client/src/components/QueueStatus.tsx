import { Loader2 } from "lucide-react";

/**
 * Estados da fila da cozinha e do painel de pedidos quando ainda não há dado na tela — "sem dado" não é o mesmo que "sem
 * pedido" —, mais o aviso de atualização que falhou por cima de uma fila já carregada.
 */
export function QueueUnavailable({ subject, error, isOffline }: { subject: string; error: { message: string } | null | undefined; isOffline: boolean }) {
  if (error) return <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800"><p className="font-semibold">Não foi possível carregar {subject}.</p><p className="mt-1">{error.message}</p></div>;
  if (isOffline) return <div role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900"><p className="font-semibold">Sem conexão e sem pedidos salvos neste aparelho.</p><p className="mt-1">Assim que a internet voltar, {subject} aparece aqui.</p></div>;
  return <div role="status" className="flex items-center justify-center gap-3 p-12 text-sm text-muted-foreground"><Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-primary" />Carregando {subject}…</div>;
}

export function QueueRefreshError({ error, updatedAt }: { error: { message: string }; updatedAt: number | undefined }) {
  const time = updatedAt ? new Date(updatedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : null;
  return <div role="alert" className="mb-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"><p className="font-semibold">Não foi possível atualizar. {time ? `Mostrando os pedidos de ${time}.` : "Mostrando os últimos pedidos carregados."}</p><p className="mt-1">{error.message}</p></div>;
}
