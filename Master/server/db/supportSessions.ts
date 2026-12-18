import { and, asc, desc, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import { generateSupportToken, SUPPORT_REDEEM_WINDOW_MS } from "../_core/supportToken";
import { ENV } from "../_core/env";
import { getDb } from "./client";
import { supportSessions, type SupportMode } from "../../drizzle/schema";

export async function createSupportSession(input: { restaurantId: number; platformAdminId: number; issuedFromIp?: string; mode: SupportMode; reason: string }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const { token, tokenHash } = generateSupportToken();
  const now = Date.now();
  const expiresAt = now + ENV.supportSessionTtlMs;
  const [inserted] = await db.insert(supportSessions).values({
    restaurantId: input.restaurantId,
    platformAdminId: input.platformAdminId,
    tokenHash,
    issuedAt: now,
    expiresAt,
    issuedFromIp: input.issuedFromIp,
    mode: input.mode,
    reason: input.reason,
  });
  return { id: inserted.insertId, token, expiresAt };
}

/**
 * Sessão que ocupa o restaurante: já resgatada e ainda válida, ou link emitido que ainda pode ser
 * resgatado (3 min). Com beforeId, só olha sessões mais antigas que a informada — usado depois do
 * insert para decidir, de forma determinística, quem vence quando dois operadores abrem ao mesmo tempo.
 */
export async function findBlockingSupportSession(restaurantId: number, options: { beforeId?: number } = {}) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const now = Date.now();
  const conditions = [
    eq(supportSessions.restaurantId, restaurantId),
    isNull(supportSessions.endedAt),
    gt(supportSessions.expiresAt, now),
    or(isNotNull(supportSessions.usedAt), gt(supportSessions.issuedAt, now - SUPPORT_REDEEM_WINDOW_MS)),
  ];
  if (options.beforeId !== undefined) conditions.push(lt(supportSessions.id, options.beforeId));
  const [session] = await db.select().from(supportSessions).where(and(...conditions)).orderBy(asc(supportSessions.id)).limit(1);
  return session;
}

/** Link ainda não resgatado do mesmo operador neste restaurante (cliquei duas vezes): é substituído pelo novo. */
export async function endPendingSupportLinks(restaurantId: number, platformAdminId: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  await db
    .update(supportSessions)
    .set({ endedAt: Date.now() })
    .where(and(eq(supportSessions.restaurantId, restaurantId), eq(supportSessions.platformAdminId, platformAdminId), isNull(supportSessions.usedAt), isNull(supportSessions.endedAt)));
}

export async function setSupportSessionMode(supportSessionId: number, mode: SupportMode) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  await db.update(supportSessions).set({ mode }).where(eq(supportSessions.id, supportSessionId));
}

/**
 * Sempre filtrado por restaurantId (resolvido da própria API key de quem
 * chama, nunca de um valor enviado no input) — é isso que impede o
 * restaurante B de resgatar/encerrar um token emitido pra restaurante A.
 */
export async function getOwnSupportSession(restaurantId: number, tokenHash: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [session] = await db
    .select()
    .from(supportSessions)
    .where(and(eq(supportSessions.tokenHash, tokenHash), eq(supportSessions.restaurantId, restaurantId)))
    .limit(1);
  return session;
}

export async function getSupportSessionById(restaurantId: number, supportSessionId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [session] = await db
    .select()
    .from(supportSessions)
    .where(and(eq(supportSessions.id, supportSessionId), eq(supportSessions.restaurantId, restaurantId)))
    .limit(1);
  return session;
}

/** Compare-and-swap: só marca usado se ainda estiver null — garante uso único mesmo sob chamadas concorrentes pro mesmo token. */
export async function markSupportSessionUsed(supportSessionId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const result = await db
    .update(supportSessions)
    .set({ usedAt: Date.now() })
    .where(and(eq(supportSessions.id, supportSessionId), isNull(supportSessions.usedAt)));
  return result[0].affectedRows === 1;
}

/** Sessões de suporte em andamento: já resgatadas, não encerradas e ainda dentro do prazo. */
export async function listActiveSupportSessions() {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(supportSessions)
    .where(and(isNotNull(supportSessions.usedAt), isNull(supportSessions.endedAt), gt(supportSessions.expiresAt, Date.now())))
    .orderBy(desc(supportSessions.issuedAt));
}

export async function getSupportSessionByIdAnyRestaurant(supportSessionId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [session] = await db.select().from(supportSessions).where(eq(supportSessions.id, supportSessionId)).limit(1);
  return session;
}

export async function markSupportSessionEnded(supportSessionId: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  await db.update(supportSessions).set({ endedAt: Date.now() }).where(eq(supportSessions.id, supportSessionId));
}
