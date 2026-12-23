import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { features, kitchenDevices, kitchenPairingRequests, planFeatures, plans, platformAuditLog, restaurantKitchenSettings, restaurants, subscriptions } from "../drizzle/schema";
import { GRANTABLE_MASTER_AREAS } from "../shared/permissions";
import { deviceSituation, isPairingCode, normalizePairingCode, PAIRING_TTL_MS } from "../shared/kitchenDevices";
import type { TrpcContext } from "./_core/context";
import { clearRateLimit } from "./_core/rateLimit";
import { getDb } from "./db/client";
import { hashPairingCode, MAX_PENDING_PAIRINGS } from "./db/kitchenDevices";
import { saveKitchenTv } from "./db/kitchenTv";
import { appRouter } from "./routers";

const admin = (over: object = {}) => ({ id: 1, email: "dono@teste.local", role: "owner", active: true, permissions: [...GRANTABLE_MASTER_AREAS], systems: ["comandiva"], securityEnabled: true, totpEnabled: true, ...over });
const base = { req: { ip: "127.0.0.1", headers: {} }, res: {}, operator: false, restaurant: null, platformAdmin: null };
const panel = (over: object = {}) => appRouter.createCaller({ ...base, platformAdmin: admin(over) } as unknown as TrpcContext).masterPanel.kitchenDevices;

describe("código de vinculação", () => {
  it("aceita minúsculas, espaço e traço; recusa tamanho e letras que confundem", () => {
    expect(normalizePairingCode(" abcd-2345 ")).toBe("ABCD2345");
    expect(isPairingCode("ABCD2345")).toBe(true);
    expect(isPairingCode("ABCD234")).toBe(false);
    expect(isPairingCode("ABCD234O")).toBe(false);
  });
  it("situação do aparelho", () => {
    const now = Date.now();
    expect(deviceSituation({ revokedAt: now, lastSeenAt: now }, now)).toBe("revoked");
    expect(deviceSituation({ revokedAt: null, lastSeenAt: null }, now)).toBe("never");
    expect(deviceSituation({ revokedAt: null, lastSeenAt: now - 60_000 }, now)).toBe("active");
    expect(deviceSituation({ revokedAt: null, lastSeenAt: now - 25 * 3600_000 }, now)).toBe("inactive");
  });
});

/** Vinculação, revogação e isolamento contra um MySQL de verdade. Só roda com DATABASE_URL (banco descartável). */
describe.skipIf(!process.env.DATABASE_URL)("aparelhos da cozinha: banco de verdade", () => {
  const tag = `kd${Date.now()}`;
  let a = 0; let b = 0; let other = 0; let planId = 0; let createdFeature = false;
  const db = async () => (await getDb())!;
  const deployment = (id: number) => appRouter.createCaller({ ...base, restaurant: { id, name: `r${id}`, status: "active", systemKey: "comandiva" } } as unknown as TrpcContext).kitchenDevice;
  const actions = async (id: number) => (await (await db()).select({ action: platformAuditLog.action }).from(platformAuditLog).where(and(eq(platformAuditLog.entityId, id), like(platformAuditLog.action, "kitchen_device.%"))).orderBy(platformAuditLog.id)).map(row => row.action);
  const pair = async (id: number, name = "TV Cozinha") => {
    const request = await deployment(id).requestPairing({ deviceInfo: "Teste/1.0" });
    const { deviceId } = await panel().approve({ restaurantId: id, code: request.code, name });
    return { ...request, deviceId: deviceId! };
  };

  beforeAll(async () => {
    const conn = await db(); const now = Date.now();
    const [feature] = await conn.select().from(features).where(eq(features.featureId, "kitchen")).limit(1);
    if (!feature) { await conn.insert(features).values({ featureId: "kitchen", name: "Cozinha", createdAt: now, updatedAt: now }); createdFeature = true; }
    planId = (await conn.insert(plans).values({ key: tag, name: "Teste", priceCents: 100, position: 903, createdAt: now, updatedAt: now }))[0].insertId;
    await conn.insert(planFeatures).values({ planId, featureId: "kitchen", createdAt: now });
    const restaurant = async (suffix: string, systemKey: "comandiva" | "tecnocel") => {
      const id = (await conn.insert(restaurants).values({ name: `${tag}${suffix}`, apiKeyHash: `${tag}${suffix}`, apiKeyPrefix: "teste", status: "active", systemKey, createdAt: now, updatedAt: now }))[0].insertId;
      await conn.insert(subscriptions).values({ restaurantId: id, planId, status: "active", startedAt: now, currentPeriodStart: now, currentPeriodEnd: now + 86_400_000, createdAt: now, updatedAt: now });
      return id;
    };
    a = await restaurant("a", "comandiva"); b = await restaurant("b", "comandiva"); other = await restaurant("c", "tecnocel");
    for (const id of [a, b]) await saveKitchenTv({ restaurantId: id, change: { authorized: true, mode: "BOTH" }, actor: { id: 1, label: "teste" } });
  });
  beforeEach(() => clearRateLimit("kitchen-pairing:1"));

  afterAll(async () => {
    const conn = await db(); const ids = [a, b, other];
    // A auditoria fica: o banco recusa apagar registros dela.
    await conn.delete(kitchenPairingRequests).where(inArray(kitchenPairingRequests.restaurantId, ids));
    await conn.delete(kitchenDevices).where(inArray(kitchenDevices.restaurantId, ids));
    await conn.delete(restaurantKitchenSettings).where(inArray(restaurantKitchenSettings.restaurantId, ids));
    await conn.delete(subscriptions).where(inArray(subscriptions.restaurantId, ids));
    await conn.delete(restaurants).where(inArray(restaurants.id, ids));
    await conn.delete(planFeatures).where(eq(planFeatures.planId, planId));
    await conn.delete(plans).where(eq(plans.id, planId));
    if (createdFeature) await conn.delete(features).where(eq(features.featureId, "kitchen"));
  });

  it("vincula com conferência, uma vez só, e o código nunca fica gravado em texto", async () => {
    const request = await deployment(a).requestPairing({ deviceInfo: "Mozilla/5.0 (Linux; Android 10)" });
    expect(isPairingCode(request.code)).toBe(true);
    expect(request.expiresAt - Date.now()).toBeLessThanOrEqual(PAIRING_TTL_MS);
    const [row] = await (await db()).select().from(kitchenPairingRequests).where(eq(kitchenPairingRequests.id, request.requestId));
    expect(row.codeHash).toBe(hashPairingCode(request.code));
    expect(JSON.stringify(row)).not.toContain(request.code);
    expect(await deployment(a).pairingStatus({ requestId: request.requestId })).toEqual({ status: "pending" });

    const typed = `${request.code.slice(0, 4).toLowerCase()} ${request.code.slice(4)}`;
    expect(await panel().lookup({ restaurantId: a, code: typed })).toMatchObject({ restaurantName: `${tag}a`, deviceInfo: "Mozilla/5.0 (Linux; Android 10)" });
    const { deviceId } = await panel().approve({ restaurantId: a, code: typed, name: "TV Expedição", station: "Expedição" });
    expect(await deployment(a).pairingStatus({ requestId: request.requestId })).toEqual({ status: "approved", deviceId, deviceName: "TV Expedição" });
    await expect(panel().approve({ restaurantId: a, code: request.code, name: "Outra" })).rejects.toThrow(/já foi usado/);
    expect((await panel().list({ restaurantId: a })).map(device => device.name)).toContain("TV Expedição");
    expect(await actions(a)).toEqual(expect.arrayContaining(["kitchen_device.paired", "kitchen_device.code_refused"]));
  });

  it("duas aprovações ao mesmo tempo criam um aparelho só", async () => {
    const request = await deployment(a).requestPairing({});
    const results = await Promise.allSettled([1, 2].map(n => panel().approve({ restaurantId: a, code: request.code, name: `Dupla ${n}` })));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await panel().list({ restaurantId: a })).filter(device => device.name.startsWith("Dupla"))).toHaveLength(1);
  });

  it("ISOLAMENTO: código e aparelho de um restaurante não servem para outro", async () => {
    const request = await deployment(a).requestPairing({});
    await expect(panel().lookup({ restaurantId: b, code: request.code })).rejects.toThrow(/outro restaurante/);
    await expect(panel().approve({ restaurantId: b, code: request.code, name: "Invasora" })).rejects.toThrow(/outro restaurante/);
    expect(await deployment(a).pairingStatus({ requestId: request.requestId })).toEqual({ status: "pending" });
    // A chave do B recebe a mesma resposta de um pedido que não existe, e não cancela o do A.
    expect(await deployment(b).pairingStatus({ requestId: request.requestId })).toEqual({ status: "cancelled" });
    await deployment(b).requestPairing({ replacesRequestId: request.requestId });
    expect(await deployment(a).pairingStatus({ requestId: request.requestId })).toEqual({ status: "pending" });

    const { deviceId } = await panel().approve({ restaurantId: a, code: request.code, name: "Só do A" });
    expect(await deployment(b).check({ deviceId: deviceId! })).toEqual({ active: false });
    await deployment(b).reportReuse({ deviceId: deviceId! });
    expect(await deployment(a).check({ deviceId: deviceId! })).toMatchObject({ active: true });
    expect((await panel().list({ restaurantId: b })).map(device => device.name)).not.toContain("Só do A");
  });

  it("código vencido, recusado, trocado por outro ou inexistente não vincula", async () => {
    const expired = await deployment(a).requestPairing({});
    await (await db()).update(kitchenPairingRequests).set({ expiresAt: Date.now() - 1 }).where(eq(kitchenPairingRequests.id, expired.requestId));
    await expect(panel().approve({ restaurantId: a, code: expired.code, name: "Vencida" })).rejects.toThrow(/venceu/);
    expect(await deployment(a).pairingStatus({ requestId: expired.requestId })).toEqual({ status: "expired" });

    const rejected = await deployment(a).requestPairing({});
    await panel().reject({ restaurantId: a, code: rejected.code });
    expect(await deployment(a).pairingStatus({ requestId: rejected.requestId })).toEqual({ status: "rejected" });

    const old = await deployment(a).requestPairing({});
    await deployment(a).requestPairing({ replacesRequestId: old.requestId });
    await expect(panel().lookup({ restaurantId: a, code: old.code })).rejects.toThrow(/já foi usado ou cancelado/);
    await expect(panel().lookup({ restaurantId: a, code: "ZZZZ9999" })).rejects.toThrow(/não encontrado/);
  });

  it("limite: 10 códigos errados bloqueiam até o certo; códigos em aberto têm teto", async () => {
    const request = await deployment(a).requestPairing({});
    for (let i = 0; i < 10; i++) await expect(panel().lookup({ restaurantId: a, code: "ZZZZ9999" })).rejects.toThrow(/não encontrado/);
    await expect(panel().lookup({ restaurantId: a, code: request.code })).rejects.toThrow(/Muitos códigos errados/);
    let refused = 0;
    for (let i = 0; i <= MAX_PENDING_PAIRINGS; i++) await deployment(b).requestPairing({}).catch(() => { refused += 1; });
    expect(refused).toBeGreaterThan(0);
    await (await db()).delete(kitchenPairingRequests).where(eq(kitchenPairingRequests.restaurantId, b)); // libera o teto para os outros testes
  });

  it("não vincula sem a TV liberada, sem permissão ou em outro sistema", async () => {
    const request = await deployment(a).requestPairing({});
    await saveKitchenTv({ restaurantId: a, change: { authorized: true, mode: "PRINT" }, actor: { id: 1, label: "teste" } });
    await expect(panel().approve({ restaurantId: a, code: request.code, name: "Sem TV" })).rejects.toThrow(/não está liberada/);
    await saveKitchenTv({ restaurantId: a, change: { authorized: true, mode: "BOTH" }, actor: { id: 1, label: "teste" } });

    const noArea = panel({ role: "member", permissions: ["planos"] });
    await expect(noArea.list({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(noArea.approve({ restaurantId: a, code: request.code, name: "Sem área" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const otherSystem = panel({ role: "member", systems: ["tecnocel"], systemAccess: "tecnocel" });
    await expect(otherSystem.approve({ restaurantId: a, code: request.code, name: "Outro sistema" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await otherSystem.list({})).toEqual([]);
    await expect(panel({ systems: ["comandiva", "tecnocel"] }).list({ restaurantId: other })).rejects.toThrow();
    // Sem chave de API, as rotas do restaurante recusam; e a chave de API não abre o painel.
    await expect(appRouter.createCaller(base as unknown as TrpcContext).kitchenDevice.requestPairing({})).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(appRouter.createCaller({ ...base, restaurant: { id: a, name: "a", status: "active" } } as unknown as TrpcContext).masterPanel.kitchenDevices.list({})).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("renomeia, revoga, desvincula e registra; revogar de novo não duplica", async () => {
    const { deviceId, requestId } = await pair(b, "TV Velha");
    expect(await deployment(b).check({ deviceId })).toEqual({ active: true, name: "TV Velha" });
    await panel().rename({ deviceId, name: "TV Nova", station: "Chapa" });
    const listed = (await panel().list({ restaurantId: b })).find(device => device.id === deviceId)!;
    expect(listed).toMatchObject({ name: "TV Nova", station: "Chapa", revokedAt: null });
    expect(listed.lastSeenAt).toBeGreaterThan(0);

    const outsider = panel({ role: "member", systems: ["tecnocel"], systemAccess: "tecnocel" });
    await expect(outsider.revoke({ deviceId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await panel().revoke({ deviceId });
    await panel().revoke({ deviceId });
    expect(await deployment(b).check({ deviceId })).toEqual({ active: false });
    // Revogado antes de a TV buscar a credencial: o pedido aprovado também deixa de valer.
    expect(await deployment(b).pairingStatus({ requestId })).toEqual({ status: "cancelled" });
    await panel().unlink({ deviceId });
    expect((await panel().list({ restaurantId: b })).some(device => device.id === deviceId)).toBe(false);
    await expect(panel().rename({ deviceId, name: "Fantasma" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await actions(b)).filter(action => action !== "kitchen_device.code_refused")).toEqual(["kitchen_device.paired", "kitchen_device.renamed", "kitchen_device.revoked", "kitchen_device.unlinked"]);
    expect((await panel().history({ restaurantId: b })).length).toBeGreaterThanOrEqual(4);
  });
});
