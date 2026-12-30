import { and, desc, eq, gte } from "drizzle-orm";
import { accountAuditLog } from "../../drizzle/schema";
import { getDb } from "./client";

/**
 * Grava uma ação administrativa sensível (equipe/permissões, gateway de
 * pagamento, chave Pix) — ver drizzle/schema.ts::accountAuditLog. NUNCA
 * passe o valor de uma credencial/senha em `before`/`after`: só campos que
 * são seguros de aparecer na tela de Auditoria (ex.: `{ changed: true }`
 * pra uma chave, nunca a chave em si).
 */
export async function recordAccountAudit(input: {
  actorUserId: number | null;
  actorName: string;
  action: string;
  entityType?: string;
  entityId?: number;
  before?: unknown;
  after?: unknown;
  ip?: string;
}) {
  const db = await getDb();
  if (!db) return;
  await db.insert(accountAuditLog).values({
    actorUserId: input.actorUserId,
    actorName: input.actorName,
    action: input.action,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    beforeJson: input.before !== undefined ? JSON.stringify(input.before) : null,
    afterJson: input.after !== undefined ? JSON.stringify(input.after) : null,
    ip: input.ip ?? null,
    createdAt: Date.now(),
  });
}

// Endereços de onde cada conta já entrou com sucesso, guardados na própria
// trilha de auditoria (sobrevive a reinício do servidor). Usado pelo login
// (server/routers/team.ts) para não trancar o dono fora quando terceiros
// estouram o limite da conta.
const LOGIN_IP_ACTION = "team.loginNewIp";
const LOGIN_IP_MEMORY_MS = 90 * 24 * 60 * 60 * 1000;

export async function isKnownLoginIp(username: string, ip: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db
    .select({ after: accountAuditLog.afterJson })
    .from(accountAuditLog)
    .where(and(eq(accountAuditLog.action, LOGIN_IP_ACTION), eq(accountAuditLog.ip, ip), gte(accountAuditLog.createdAt, Date.now() - LOGIN_IP_MEMORY_MS)));
  // O mesmo formato que rememberLoginIp grava.
  return rows.some(row => row.after === JSON.stringify({ username }));
}

export async function rememberLoginIp(input: { userId: number; actorName: string; username: string; ip: string }): Promise<void> {
  if (await isKnownLoginIp(input.username, input.ip)) return;
  await recordAccountAudit({ actorUserId: input.userId, actorName: input.actorName, action: LOGIN_IP_ACTION, entityType: "user", entityId: input.userId, after: { username: input.username }, ip: input.ip });
}

export type AccountAuditEntry = typeof accountAuditLog.$inferSelect;

export async function listAccountAuditEntries(limit: number): Promise<AccountAuditEntry[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(accountAuditLog).orderBy(desc(accountAuditLog.createdAt)).limit(limit);
}
