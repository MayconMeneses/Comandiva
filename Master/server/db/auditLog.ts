import { and, desc, eq, lt, notInArray, sql } from "drizzle-orm";
import { getDb, type DbOrTx } from "./client";
import { platformAuditLog, restaurants } from "../../drizzle/schema";

export async function recordPlatformAuditLog(input: {
  actorAdminId?: number | null;
  actorLabel: string;
  action: string;
  entityType?: string;
  entityId?: number;
  before?: unknown;
  after?: unknown;
  ip?: string;
}, /** Transação do chamador: o registro só fica se a mudança também ficar. */ conn?: DbOrTx) {
  const db = conn ?? await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  await db.insert(platformAuditLog).values({
    actorAdminId: input.actorAdminId ?? null,
    actorLabel: input.actorLabel,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    beforeJson: input.before !== undefined ? JSON.stringify(input.before) : null,
    afterJson: input.after !== undefined ? JSON.stringify(input.after) : null,
    ip: input.ip,
    createdAt: Date.now(),
  });
}

/** `systems`: quando informado, esconde os registros de clientes de outros sistemas (conta que não enxerga todos). */
export async function listPlatformAuditLog(filters: { action?: string; entityType?: string; entityId?: number; actorAdminId?: number; limit?: number; beforeId?: number; systems?: string[] } = {}) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [
    filters.action ? eq(platformAuditLog.action, filters.action) : undefined,
    filters.entityType ? eq(platformAuditLog.entityType, filters.entityType) : undefined,
    filters.entityId !== undefined ? eq(platformAuditLog.entityId, filters.entityId) : undefined,
    filters.actorAdminId !== undefined ? eq(platformAuditLog.actorAdminId, filters.actorAdminId) : undefined,
    filters.beforeId !== undefined ? lt(platformAuditLog.id, filters.beforeId) : undefined,
    filters.systems
      ? sql`NOT (${platformAuditLog.entityType} = 'restaurant' AND ${platformAuditLog.entityId} IN (SELECT ${restaurants.id} FROM ${restaurants} WHERE ${filters.systems.length ? notInArray(restaurants.systemKey, filters.systems) : sql`1 = 1`}))`
      : undefined,
  ].filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));
  return db
    .select()
    .from(platformAuditLog)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(platformAuditLog.id))
    .limit(Math.min(filters.limit ?? 50, 200));
}
