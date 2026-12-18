import { TRPCError } from "@trpc/server";
import { ENV } from "./env";
import { forgetSupportStatus, type SupportSessionPayload } from "./supportSession";

/**
 * Registro PRÉVIO de alterações em Modo Suporte (contrato do Master: support.logWrite).
 * Toda mutation feita sob sessão de suporte é registrada no Master ANTES de executar,
 * e só executa se o Master responder `accepted: true`. O Master é a fonte da verdade
 * do modo: sessão em "leitura", encerrada ou expirada é recusada. Falha fechada: sem
 * resposta confiável do Master, a alteração não acontece.
 */

const KEY = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const PROCEDURE_PATH = /^[A-Za-z][A-Za-z0-9_.]{0,99}$/;
const ID_KEY = /(^id$|Id$|Ids$)/;
const LOG_WRITE_TIMEOUT_MS = 5_000;

export type SupportWriteSummary = {
  fields: string[];
  ids: Record<string, number | number[]>;
  codes: Record<string, string>;
  flags: Record<string, boolean>;
};

function isSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Resumo SEGURO do input: só nomes de campo, ids numéricos e booleanos do primeiro nível.
 * Nunca leva texto (nome, telefone, endereço, observação, valores de pagamento): o Master
 * recusa a chamada inteira se vier texto livre, e ele não deve guardar dado operacional.
 */
export function buildSupportWriteSummary(input: unknown): SupportWriteSummary {
  const summary: SupportWriteSummary = { fields: [], ids: {}, codes: {}, flags: {} };
  if (!input || typeof input !== "object" || Array.isArray(input)) return summary;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (!KEY.test(key)) continue;
    if (summary.fields.length < 40) summary.fields.push(key);
    if (ID_KEY.test(key) && Object.keys(summary.ids).length < 20) {
      if (isSafeInt(value)) summary.ids[key] = value;
      else if (Array.isArray(value) && value.length <= 20 && value.every(isSafeInt)) summary.ids[key] = value;
    }
    if (typeof value === "boolean" && Object.keys(summary.flags).length < 20) summary.flags[key] = value;
  }
  return summary;
}

const REFUSAL_MESSAGES: Record<string, string> = {
  modo_leitura: "Modo Suporte em somente leitura: peça ao Painel Master para liberar alterações.",
  sessao_inativa: "A sessão de Modo Suporte foi encerrada ou expirou.",
};

/** Registra a alteração no Master e lança FORBIDDEN se ela não puder acontecer. */
export async function registerSupportWriteOrThrow(path: string, input: unknown, session: SupportSessionPayload): Promise<void> {
  // Atalho local: o modo vem do Master (checkSession a cada ~15 s). O Master confere de novo no logWrite.
  if (session.mode !== "alteracao") throw new TRPCError({ code: "FORBIDDEN", message: REFUSAL_MESSAGES.modo_leitura });
  if (!ENV.saasCoreUrl || !ENV.saasCoreApiKey || !PROCEDURE_PATH.test(path)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Não foi possível registrar a alteração no Painel Master. Nada foi alterado." });
  }

  let accepted = false;
  let reason: string | undefined;
  try {
    const response = await fetch(`${ENV.saasCoreUrl.replace(/\/+$/, "")}/api/trpc/support.logWrite`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ENV.saasCoreApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ supportSessionId: session.supportSessionId, procedurePath: path, summary: buildSupportWriteSummary(input) }),
      signal: AbortSignal.timeout(LOG_WRITE_TIMEOUT_MS),
    });
    if (response.ok) {
      const body = (await response.json()) as { result?: { data?: { accepted?: unknown; reason?: unknown } } };
      accepted = body.result?.data?.accepted === true;
      reason = typeof body.result?.data?.reason === "string" ? body.result.data.reason : undefined;
    }
  } catch {
    accepted = false;
  }

  if (accepted) return;
  // Recusa por modo ou sessão: a próxima requisição reconsulta o Master em vez de usar o cache.
  if (reason) forgetSupportStatus(session.supportSessionId);
  throw new TRPCError({
    code: "FORBIDDEN",
    message: (reason && REFUSAL_MESSAGES[reason]) || "Não foi possível registrar a alteração no Painel Master. Nada foi alterado.",
  });
}
