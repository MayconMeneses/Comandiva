import { trpc } from "@/lib/trpc";

const ACTION_LABEL: Record<string, string> = {
  "kitchen_device.paired": "Aparelho vinculado",
  "kitchen_device.rejected": "Pedido recusado",
  "kitchen_device.renamed": "Aparelho renomeado",
  "kitchen_device.revoked": "Acesso revogado",
  "kitchen_device.unlinked": "Aparelho desvinculado",
  "kitchen_device.code_refused": "Código errado ou vencido",
  "kitchen_device.token_reuse": "Credencial repetida: acesso revogado pelo sistema",
};

function describe(entry: { action: string; afterJson: string | null }): string {
  const label = ACTION_LABEL[entry.action] ?? entry.action;
  const name = entry.afterJson ? (JSON.parse(entry.afterJson) as { name?: string }).name : undefined;
  return name ? `${label} (${name})` : label;
}

export function DeviceHistory({ restaurantId }: { restaurantId: number }) {
  const history = trpc.masterPanel.kitchenDevices.history.useQuery({ restaurantId });
  if (history.error) return <p className="text-xs text-red-700" role="alert">{history.error.message}</p>;
  if (!history.data?.length) return null;
  return (
    <ul className="space-y-1 border-t border-border pt-2 text-xs text-ink-soft" aria-label="Histórico dos aparelhos">
      {history.data.map(entry => <li key={entry.id}>{new Date(entry.createdAt).toLocaleString("pt-BR")} · {entry.actorLabel} · {describe(entry)}</li>)}
    </ul>
  );
}
