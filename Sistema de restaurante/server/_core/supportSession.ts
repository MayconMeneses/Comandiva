import { SignJWT, jwtVerify } from "jose";
import { ENV } from "./env";

/** Modo da sessão no Painel Master: "leitura" só consulta; "alteracao" também altera (com registro prévio). */
export type SupportMode = "leitura" | "alteracao";

/** O que vai assinado no cookie de suporte. O modo NÃO vai aqui: muda no Master a qualquer momento. */
export type SupportSessionClaims = {
  supportSessionId: number;
  restaurantName: string;
  platformAdminEmail: string;
  expiresAt: number; // epoch ms — espelha support_sessions.expiresAt do saas-core
                      // exatamente; nunca estendido localmente (relógio único).
};

/** Sessão de suporte no contexto: o cookie + o modo atual, lido do Master a cada revalidação. */
export type SupportSessionPayload = SupportSessionClaims & { mode: SupportMode };

function getSecret() {
  return new TextEncoder().encode(ENV.supportSessionSecret);
}

export async function createSupportSessionToken(claims: SupportSessionClaims): Promise<string> {
  const { supportSessionId, restaurantName, platformAdminEmail, expiresAt } = claims;
  const payload: SupportSessionClaims = { supportSessionId, restaurantName, platformAdminEmail, expiresAt };
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setExpirationTime(Math.floor(payload.expiresAt / 1000))
    .sign(getSecret());
}

// ---- Revalidação no Painel Master -------------------------------------------
// O JWT acima só prova que a sessão FOI emitida e ainda não expirou. Sem esta
// consulta, encerrar a sessão no Painel Master (ou pausar o admin que a abriu)
// não derrubava nada no restaurante até o JWT expirar, e um cookie copiado
// continuava valendo mesmo depois do "Sair" (auditoria 2026-10-10).
// Cache curto pra não chamar o saas-core a cada requisição (o painel consulta a
// cada poucos segundos); FALHA FECHADA: sem resposta confiável, sem suporte.
export const SUPPORT_STATUS_CACHE_MS = 15_000;
const SUPPORT_STATUS_TIMEOUT_MS = 3_000;
type SupportStatus = { active: boolean; mode: SupportMode };
const statusCache = new Map<number, SupportStatus & { checkedAt: number }>();

export function clearSupportStatusCache() {
  statusCache.clear();
}

/** Esquece o status de uma sessão (ex.: o Master recusou uma alteração por sessão inativa). */
export function forgetSupportStatus(supportSessionId: number) {
  statusCache.delete(supportSessionId);
}

/**
 * Pergunta ao Master se a sessão continua valendo e em qual modo. FALHA FECHADA:
 * sem resposta confiável, a sessão vale como inativa. Modo ausente ou desconhecido
 * vale como "leitura" (Master antigo, ou resposta estranha, nunca libera alteração).
 */
export async function getSupportSessionStatus(supportSessionId: number, now = Date.now()): Promise<SupportStatus> {
  const cached = statusCache.get(supportSessionId);
  if (cached && now - cached.checkedAt < SUPPORT_STATUS_CACHE_MS) return { active: cached.active, mode: cached.mode };

  let active = false;
  let mode: SupportMode = "leitura";
  if (ENV.saasCoreUrl && ENV.saasCoreApiKey) {
    try {
      const response = await fetch(`${ENV.saasCoreUrl.replace(/\/+$/, "")}/api/trpc/support.checkSession`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ENV.saasCoreApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ supportSessionId }),
        signal: AbortSignal.timeout(SUPPORT_STATUS_TIMEOUT_MS),
      });
      if (response.ok) {
        const body = (await response.json()) as { result?: { data?: { active?: unknown; mode?: unknown } } };
        active = body.result?.data?.active === true;
        mode = body.result?.data?.mode === "alteracao" ? "alteracao" : "leitura";
      }
    } catch {
      active = false;
    }
  }

  if (statusCache.size > 200) {
    for (const [id, entry] of statusCache) if (now - entry.checkedAt > 10 * 60_000) statusCache.delete(id);
  }
  statusCache.set(supportSessionId, { active, mode, checkedAt: now });
  return { active, mode };
}

export async function isSupportSessionStillActive(supportSessionId: number, now = Date.now()): Promise<boolean> {
  return (await getSupportSessionStatus(supportSessionId, now)).active;
}

export async function verifySupportSessionToken(cookieValue: string | undefined): Promise<SupportSessionClaims | null> {
  if (!cookieValue || !ENV.supportSessionSecret) return null;
  try {
    const { payload } = await jwtVerify(cookieValue, getSecret(), { algorithms: ["HS256"] });
    const { supportSessionId, restaurantName, platformAdminEmail, expiresAt } = payload as Record<string, unknown>;
    if (typeof supportSessionId !== "number" || typeof restaurantName !== "string" || typeof platformAdminEmail !== "string" || typeof expiresAt !== "number") {
      return null;
    }
    return { supportSessionId, restaurantName, platformAdminEmail, expiresAt };
  } catch {
    return null;
  }
}
