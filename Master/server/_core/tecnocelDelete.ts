import { postSignedToTecnocel } from "./tecnocelProvision";

/**
 * Exclusão definitiva da loja no Tecnocel (contrato em Loja de celular/docs/PLATFORM_API.md 3.1.1). Repetir é seguro:
 * loja já excluída responde sem número, e então não há mais nada a apagar lá.
 */
export type TecnocelDeleteResult =
  | { ok: true; storeId: number | null; filesRemoved: boolean }
  | { ok: false; kind: "not_configured" | "unauthorized" | "unavailable"; message: string };

const MESSAGES = {
  not_configured: "A ligação com o Tecnocel não está configurada.",
  unauthorized: "O Tecnocel recusou a assinatura do Master.",
  unavailable: "O Tecnocel não respondeu ou recusou a exclusão.",
} as const;

export async function deleteTecnocelStore(input: { clientId: number; operator: string }): Promise<TecnocelDeleteResult> {
  const first = await request(input);
  if (!first.ok || first.storeId === null || first.filesRemoved) return first;
  // A loja saiu do banco, mas algum arquivo ficou: uma segunda chamada, com o número dela, refaz só a limpeza.
  const again = await request({ ...input, storeId: first.storeId });
  return { ok: true, storeId: first.storeId, filesRemoved: again.ok && again.filesRemoved };
}

async function request(input: { clientId: number; operator: string; storeId?: number }): Promise<TecnocelDeleteResult> {
  // Prazo maior que o do cadastro: uma loja com muito histórico demora mais para sair do banco.
  const response = await postSignedToTecnocel("/platform/stores/delete", { action: "delete-store", ...input }, 60_000);
  if (response === "not_configured") return fail("not_configured");
  if (!response) return fail("unavailable");
  if (response.status === 401) return fail("unauthorized");
  if (response.status !== 200) return fail("unavailable");
  const data = (await response.json().catch(() => null)) as { storeId?: unknown; filesRemoved?: unknown } | null;
  const storeId = data?.storeId;
  if (!data || (storeId !== null && !(typeof storeId === "number" && Number.isInteger(storeId) && storeId > 0))) return fail("unavailable");
  return { ok: true, storeId, filesRemoved: data.filesRemoved !== false };
}

function fail(kind: keyof typeof MESSAGES): TecnocelDeleteResult {
  return { ok: false, kind, message: MESSAGES[kind] };
}
