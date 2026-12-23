import { and, count, desc, eq, gt, isNull, like, lt, or } from "drizzle-orm";
import { createHmac, randomInt } from "node:crypto";
import { kitchenDevices, kitchenPairingRequests, platformAuditLog, restaurants } from "../../drizzle/schema";
import { PAIRING_ALPHABET, PAIRING_CODE_LENGTH, PAIRING_TTL_MS } from "../../shared/kitchenDevices";
import { ENV } from "../_core/env";
import { recordPlatformAuditLog } from "./auditLog";
import { getDb } from "./client";

/** Códigos vivos por restaurante: a tela da TV é pública, então ninguém pode encher a tabela por ela. */
export const MAX_PENDING_PAIRINGS = 20;
const KEEP_REQUESTS_MS = 24 * 60 * 60 * 1000;
/** O aparelho consulta a cada poucos segundos; gravar "visto agora" uma vez por minuto basta. */
const SEEN_WRITE_EVERY_MS = 60_000;

export type Actor = { id: number | null; label: string; ip?: string };

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  return db;
}

export function generatePairingCode(): string {
  return Array.from({ length: PAIRING_CODE_LENGTH }, () => PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)]).join("");
}

/** HMAC, e não hash simples: 8 caracteres seriam descobertos por força bruta em quem copiasse o banco. */
export function hashPairingCode(code: string): string {
  return createHmac("sha256", ENV.platformJwtSecret).update(`kitchen-pairing:${code}`).digest("hex");
}

// ---- Lado do restaurante (chave de API) ----------------------------------------------------------------------------

export async function createPairingRequest(input: { restaurantId: number; deviceInfo: string | null; replacesRequestId?: number }) {
  const db = await requireDb();
  const now = Date.now();
  const { restaurantId } = input;
  await db.delete(kitchenPairingRequests).where(lt(kitchenPairingRequests.expiresAt, now - KEEP_REQUESTS_MS));
  // A mesma TV pediu outro código: o anterior deixa de valer.
  if (input.replacesRequestId) await cancelPairingRequest(restaurantId, input.replacesRequestId);
  const [pending] = await db.select({ total: count() }).from(kitchenPairingRequests)
    .where(and(eq(kitchenPairingRequests.restaurantId, restaurantId), eq(kitchenPairingRequests.status, "pending"), gt(kitchenPairingRequests.expiresAt, now)));
  if (pending.total >= MAX_PENDING_PAIRINGS) return undefined;
  const code = generatePairingCode();
  const expiresAt = now + PAIRING_TTL_MS;
  const [result] = await db.insert(kitchenPairingRequests).values({ restaurantId, codeHash: hashPairingCode(code), deviceInfo: input.deviceInfo, expiresAt, createdAt: now, updatedAt: now });
  return { requestId: result.insertId, code, expiresAt };
}

async function cancelPairingRequest(restaurantId: number, requestId: number) {
  const db = await requireDb();
  await db.update(kitchenPairingRequests).set({ status: "cancelled", updatedAt: Date.now() })
    .where(and(eq(kitchenPairingRequests.id, requestId), eq(kitchenPairingRequests.restaurantId, restaurantId), eq(kitchenPairingRequests.status, "pending")));
}

/** Sempre filtrado pelo restaurante da chave de API: pedido de outra loja responde igual a um que não existe. */
export async function getPairingStatus(restaurantId: number, requestId: number) {
  const db = await requireDb();
  const [row] = await db.select({ status: kitchenPairingRequests.status, expiresAt: kitchenPairingRequests.expiresAt, deviceId: kitchenDevices.id, deviceName: kitchenDevices.name, revokedAt: kitchenDevices.revokedAt })
    .from(kitchenPairingRequests)
    .leftJoin(kitchenDevices, eq(kitchenDevices.id, kitchenPairingRequests.deviceId))
    .where(and(eq(kitchenPairingRequests.id, requestId), eq(kitchenPairingRequests.restaurantId, restaurantId))).limit(1);
  if (!row) return { status: "cancelled" as const };
  if (row.status === "approved") return row.deviceId && !row.revokedAt ? { status: "approved" as const, deviceId: row.deviceId, deviceName: row.deviceName ?? "" } : { status: "cancelled" as const };
  if (row.status === "pending" && row.expiresAt <= Date.now()) return { status: "expired" as const };
  return { status: row.status };
}

/** O aparelho continua valendo? Aproveita a consulta para registrar o último sinal dele. */
export async function checkKitchenDevice(restaurantId: number, deviceId: number) {
  const db = await requireDb();
  const [device] = await db.select({ name: kitchenDevices.name, revokedAt: kitchenDevices.revokedAt }).from(kitchenDevices)
    .where(and(eq(kitchenDevices.id, deviceId), eq(kitchenDevices.restaurantId, restaurantId))).limit(1);
  if (!device || device.revokedAt) return { active: false as const };
  const now = Date.now();
  await db.update(kitchenDevices).set({ lastSeenAt: now })
    .where(and(eq(kitchenDevices.id, deviceId), or(isNull(kitchenDevices.lastSeenAt), lt(kitchenDevices.lastSeenAt, now - SEEN_WRITE_EVERY_MS))));
  return { active: true as const, name: device.name };
}

// ---- Lado do painel ------------------------------------------------------------------------------------------------

export type PairingLookup = { id: number; restaurantId: number; deviceInfo: string | null; createdAt: number; expiresAt: number };
export type PairingProblem = "not_found" | "expired" | "used";
type FoundPairing = { ok: true; request: PairingLookup } | { ok: false; reason: PairingProblem };

function judge(row: typeof kitchenPairingRequests.$inferSelect | undefined, now: number): FoundPairing {
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== "pending") return { ok: false, reason: "used" };
  if (row.expiresAt <= now) return { ok: false, reason: "expired" };
  return { ok: true, request: { id: row.id, restaurantId: row.restaurantId, deviceInfo: row.deviceInfo, createdAt: row.createdAt, expiresAt: row.expiresAt } };
}

export async function findPairingByCode(code: string): Promise<FoundPairing> {
  const db = await requireDb();
  const [row] = await db.select().from(kitchenPairingRequests).where(eq(kitchenPairingRequests.codeHash, hashPairingCode(code))).limit(1);
  return judge(row, Date.now());
}

/** Aprova ou recusa um código numa transação, com a auditoria. A trava da linha garante que ele serve uma vez só. */
export async function decidePairing(input: { code: string; restaurantId: number; actor: Actor & { id: number }; decision: { approve: true; name: string; station: string | null } | { approve: false } }) {
  const db = await requireDb();
  const { restaurantId, actor, decision } = input;
  return db.transaction(async tx => {
    const now = Date.now();
    const [row] = await tx.select().from(kitchenPairingRequests).where(eq(kitchenPairingRequests.codeHash, hashPairingCode(input.code))).limit(1).for("update");
    const found = judge(row, now);
    if (!found.ok) return found;
    if (found.request.restaurantId !== restaurantId) return { ok: false as const, reason: "other_restaurant" as const };
    let deviceId: number | null = null;
    if (decision.approve) {
      const [created] = await tx.insert(kitchenDevices).values({ restaurantId, name: decision.name, station: decision.station, deviceInfo: found.request.deviceInfo, pairedAt: now, pairedByAdminId: actor.id, updatedAt: now });
      deviceId = created.insertId;
    }
    await tx.update(kitchenPairingRequests).set({ status: decision.approve ? "approved" : "rejected", deviceId, updatedAt: now }).where(eq(kitchenPairingRequests.id, found.request.id));
    await audit(tx, restaurantId, actor, decision.approve ? "kitchen_device.paired" : "kitchen_device.rejected", undefined, decision.approve ? { deviceId, name: decision.name, station: decision.station } : { requestId: found.request.id });
    return { ok: true as const, deviceId };
  });
}

type Tx = Parameters<Parameters<Awaited<ReturnType<typeof requireDb>>["transaction"]>[0]>[0];

/** `entityType: "restaurant"`: a auditoria já filtra por sistema a partir do restaurante. */
function audit(tx: Tx, restaurantId: number, actor: Actor, action: string, before: unknown, after: unknown) {
  return recordPlatformAuditLog({ actorAdminId: actor.id, actorLabel: actor.label, action, entityType: "restaurant", entityId: restaurantId, before, after, ip: actor.ip }, tx);
}

export async function listKitchenDevices(restaurantId?: number) {
  const db = await requireDb();
  return db.select({ id: kitchenDevices.id, restaurantId: kitchenDevices.restaurantId, restaurantName: restaurants.name, systemKey: restaurants.systemKey, name: kitchenDevices.name, station: kitchenDevices.station, deviceInfo: kitchenDevices.deviceInfo, pairedAt: kitchenDevices.pairedAt, lastSeenAt: kitchenDevices.lastSeenAt, revokedAt: kitchenDevices.revokedAt })
    .from(kitchenDevices)
    .innerJoin(restaurants, eq(restaurants.id, kitchenDevices.restaurantId))
    .where(and(isNull(kitchenDevices.unlinkedAt), restaurantId ? eq(kitchenDevices.restaurantId, restaurantId) : undefined))
    .orderBy(restaurants.name, kitchenDevices.name)
    .limit(500);
}

export async function getKitchenDevice(deviceId: number) {
  const db = await requireDb();
  const [device] = await db.select().from(kitchenDevices).where(and(eq(kitchenDevices.id, deviceId), isNull(kitchenDevices.unlinkedAt))).limit(1);
  return device;
}

export async function listDeviceHistory(restaurantId: number) {
  const db = await requireDb();
  return db.select({ id: platformAuditLog.id, action: platformAuditLog.action, actorLabel: platformAuditLog.actorLabel, afterJson: platformAuditLog.afterJson, createdAt: platformAuditLog.createdAt })
    .from(platformAuditLog)
    .where(and(eq(platformAuditLog.entityType, "restaurant"), eq(platformAuditLog.entityId, restaurantId), like(platformAuditLog.action, "kitchen_device.%")))
    .orderBy(desc(platformAuditLog.id)).limit(30);
}

export type DeviceChange = { type: "rename"; name: string; station: string | null } | { type: "revoke" } | { type: "unlink" } | { type: "token_reuse" };
const CHANGE_ACTION = { rename: "kitchen_device.renamed", revoke: "kitchen_device.revoked", unlink: "kitchen_device.unlinked", token_reuse: "kitchen_device.token_reuse" } as const;

/** Repetir uma revogação não muda nada nem repete o registro. */
export async function changeKitchenDevice(input: { restaurantId: number; deviceId: number; change: DeviceChange; actor: Actor }): Promise<boolean> {
  const db = await requireDb();
  const { restaurantId, deviceId, change, actor } = input;
  return db.transaction(async tx => {
    const [device] = await tx.select().from(kitchenDevices)
      .where(and(eq(kitchenDevices.id, deviceId), eq(kitchenDevices.restaurantId, restaurantId), isNull(kitchenDevices.unlinkedAt))).limit(1).for("update");
    if (!device) return false;
    const now = Date.now();
    const before = { deviceId, name: device.name, station: device.station };
    if (change.type === "rename") {
      if (change.name === device.name && change.station === device.station) return true;
      await tx.update(kitchenDevices).set({ name: change.name, station: change.station, updatedAt: now }).where(eq(kitchenDevices.id, deviceId));
      await audit(tx, restaurantId, actor, CHANGE_ACTION.rename, before, { deviceId, name: change.name, station: change.station });
      return true;
    }
    if (change.type !== "unlink" && device.revokedAt) return true;
    await tx.update(kitchenDevices).set({ revokedAt: device.revokedAt ?? now, unlinkedAt: change.type === "unlink" ? now : null, updatedAt: now }).where(eq(kitchenDevices.id, deviceId));
    await audit(tx, restaurantId, actor, CHANGE_ACTION[change.type], undefined, before);
    return true;
  });
}
