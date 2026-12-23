import { and, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { kitchenDeviceSessions, kitchenDevices, kitchenPairings } from "../../drizzle/schema";
import { getDb, type Db } from "./client";

export const ACCESS_TTL_MS = 15 * 60 * 1000;
/** Renovado a cada uso: só vence se a TV ficar este tempo inteiro desligada. */
export const REFRESH_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** Duas abas, ou a mesma renovação reenviada, dentro deste tempo não são cópia. */
export const REUSE_GRACE_MS = 60 * 1000;
/** Quanto tempo uma renovação aposentada fica guardada para denunciar o reuso. */
const KEEP_REPLACED_MS = 7 * 24 * 60 * 60 * 1000;
const KEEP_PAIRING_MS = 24 * 60 * 60 * 1000;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DeviceTokens = { access: string; refresh: string };
export type DeviceIdentity = { deviceId: number; name: string };

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  return db;
}

const newToken = () => randomBytes(32).toString("base64url");
/** Os segredos têm 256 bits aleatórios: um hash simples já não pode ser revertido. */
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

async function issueSession(tx: Tx, deviceId: number, parentId: number | null, now: number): Promise<DeviceTokens> {
  const tokens = { access: newToken(), refresh: newToken() };
  await tx.insert(kitchenDeviceSessions).values({ deviceId, parentId, accessHash: hashToken(tokens.access), refreshHash: hashToken(tokens.refresh), accessExpiresAt: now + ACCESS_TTL_MS, expiresAt: now + REFRESH_TTL_MS, createdAt: now });
  return tokens;
}

export async function savePairing(masterRequestId: number): Promise<string> {
  const db = await requireDb();
  const now = Date.now();
  await db.delete(kitchenPairings).where(lt(kitchenPairings.createdAt, now - KEEP_PAIRING_MS));
  await db.delete(kitchenDeviceSessions).where(or(lt(kitchenDeviceSessions.expiresAt, now), lt(kitchenDeviceSessions.replacedAt, now - KEEP_REPLACED_MS)));
  const secret = newToken();
  await db.insert(kitchenPairings).values({ secretHash: hashToken(secret), masterRequestId, createdAt: now });
  return secret;
}

export async function findPairing(secret: string | undefined) {
  if (!secret) return undefined;
  const db = await requireDb();
  const [row] = await db.select().from(kitchenPairings).where(eq(kitchenPairings.secretHash, hashToken(secret))).limit(1);
  return row && row.createdAt > Date.now() - KEEP_PAIRING_MS ? row : undefined;
}

/**
 * Troca um pedido aprovado pela credencial. Pode repetir enquanto nenhuma credencial do aparelho foi usada (a resposta
 * pode ter se perdido); depois do primeiro uso o pedido está gasto.
 */
export async function redeemPairing(pairingId: number, device: { id: number; name: string }): Promise<DeviceTokens | null> {
  const db = await requireDb();
  return db.transaction(async tx => {
    const [pairing] = await tx.select({ id: kitchenPairings.id }).from(kitchenPairings).where(eq(kitchenPairings.id, pairingId)).limit(1).for("update");
    if (!pairing) return null;
    const now = Date.now();
    await tx.insert(kitchenDevices).values({ id: device.id, name: device.name, pairedAt: now }).onDuplicateKeyUpdate({ set: { name: device.name } });
    const [row] = await tx.select().from(kitchenDevices).where(eq(kitchenDevices.id, device.id)).limit(1).for("update");
    const [used] = await tx.select({ id: kitchenDeviceSessions.id }).from(kitchenDeviceSessions).where(and(eq(kitchenDeviceSessions.deviceId, device.id), isNotNull(kitchenDeviceSessions.firstUsedAt))).limit(1);
    if (row.revokedAt || used) return null;
    return issueSession(tx, device.id, null, now);
  });
}

/** Aparelho dono deste acesso, se ele ainda vale. Confere a revogação local em toda chamada. */
export async function findDeviceByAccess(access: string | undefined): Promise<(DeviceIdentity & { accessExpiresAt: number }) | null> {
  if (!access) return null;
  const db = await requireDb();
  const now = Date.now();
  const [row] = await db.select({ sessionId: kitchenDeviceSessions.id, deviceId: kitchenDevices.id, name: kitchenDevices.name, accessExpiresAt: kitchenDeviceSessions.accessExpiresAt, firstUsedAt: kitchenDeviceSessions.firstUsedAt })
    .from(kitchenDeviceSessions)
    .innerJoin(kitchenDevices, eq(kitchenDevices.id, kitchenDeviceSessions.deviceId))
    .where(and(eq(kitchenDeviceSessions.accessHash, hashToken(access)), isNull(kitchenDevices.revokedAt))).limit(1);
  if (!row || row.accessExpiresAt <= now) return null;
  if (!row.firstUsedAt) await db.update(kitchenDeviceSessions).set({ firstUsedAt: now }).where(eq(kitchenDeviceSessions.id, row.sessionId));
  return { deviceId: row.deviceId, name: row.name, accessExpiresAt: row.accessExpiresAt };
}

export type RotateResult =
  | { ok: true; tokens: DeviceTokens; device: DeviceIdentity }
  | { ok: false; reason: "unknown" }
  | { ok: false; reason: "revoked" }
  | { ok: false; reason: "reused"; deviceId: number };

/** Troca a renovação por outra. Uma renovação aposentada que reaparece depois de a nova já estar em uso derruba o aparelho. */
export async function rotateSession(refresh: string | undefined): Promise<RotateResult> {
  if (!refresh) return { ok: false, reason: "unknown" };
  const db = await requireDb();
  return db.transaction(async tx => {
    const [found] = await tx.select({ deviceId: kitchenDeviceSessions.deviceId }).from(kitchenDeviceSessions).where(eq(kitchenDeviceSessions.refreshHash, hashToken(refresh))).limit(1);
    if (!found) return { ok: false as const, reason: "unknown" as const };
    // A trava no aparelho põe em fila duas renovações simultâneas; a sessão é relida depois dela.
    const [device] = await tx.select().from(kitchenDevices).where(eq(kitchenDevices.id, found.deviceId)).limit(1).for("update");
    const [session] = await tx.select().from(kitchenDeviceSessions).where(eq(kitchenDeviceSessions.refreshHash, hashToken(refresh))).limit(1).for("update");
    const now = Date.now();
    if (!device || !session || session.expiresAt <= now) return { ok: false as const, reason: "unknown" as const };
    if (device.revokedAt) return { ok: false as const, reason: "revoked" as const };
    if (session.replacedAt && now - session.replacedAt > REUSE_GRACE_MS) {
      const [usedChild] = await tx.select({ id: kitchenDeviceSessions.id }).from(kitchenDeviceSessions).where(and(eq(kitchenDeviceSessions.parentId, session.id), isNotNull(kitchenDeviceSessions.firstUsedAt))).limit(1);
      if (usedChild) {
        await tx.update(kitchenDevices).set({ revokedAt: now }).where(eq(kitchenDevices.id, device.id));
        return { ok: false as const, reason: "reused" as const, deviceId: device.id };
      }
    }
    await tx.update(kitchenDeviceSessions).set({ replacedAt: session.replacedAt ?? now, firstUsedAt: session.firstUsedAt ?? now }).where(eq(kitchenDeviceSessions.id, session.id));
    const tokens = await issueSession(tx, device.id, session.id, now);
    return { ok: true as const, tokens, device: { deviceId: device.id, name: device.name } };
  });
}

/** Revogação recebida do Master: passa a valer aqui mesmo se ele sair do ar. */
export async function revokeDeviceLocally(deviceId: number) {
  const db = await requireDb();
  await db.update(kitchenDevices).set({ revokedAt: Date.now() }).where(and(eq(kitchenDevices.id, deviceId), isNull(kitchenDevices.revokedAt)));
}

export async function renameDeviceLocally(deviceId: number, name: string) {
  const db = await requireDb();
  await db.update(kitchenDevices).set({ name }).where(eq(kitchenDevices.id, deviceId));
}
