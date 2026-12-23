import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { kitchenDeviceSessions, kitchenDevices, kitchenPairings, orderChangeLogs, orderItems, orders } from "../drizzle/schema";

const license = vi.hoisted(() => ({ kitchenTv: { allowed: true, mode: "BOTH" as "PRINT" | "TV" | "BOTH" }, features: ["kitchen"] }));
vi.mock("./_core/license", async original => {
  const actual = await original<typeof import("./_core/license")>();
  return { ...actual, getLicenseSnapshot: async () => ({ ...(await actual.getLicenseSnapshot()), ...license }) };
});

import type { TrpcContext } from "./_core/context";
import { ENV } from "./_core/env";
import { clearKitchenDeviceCaches } from "./_core/kitchenDeviceMaster";
import { clearRateLimit } from "./_core/rateLimit";
import { getDb } from "./db";
import { REUSE_GRACE_MS } from "./db/kitchenDevices";
import { appRouter } from "./routers";

/** Um navegador: guarda os cookies que o servidor manda e os devolve na chamada seguinte. */
class Browser {
  jar = new Map<string, string>();
  options = new Map<string, Record<string, unknown>>();
  get api() {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const res = {
      cookie: (name: string, value: string, options: Record<string, unknown>) => { this.jar.set(name, value); this.options.set(name, options); },
      clearCookie: (name: string) => { this.jar.delete(name); },
    };
    return appRouter.createCaller({ user: null, supportSession: null, req: { ip: "10.0.0.9", protocol: "https", headers: { cookie, "user-agent": "TV/1.0" } }, res } as unknown as TrpcContext);
  }
  copy() { const other = new Browser(); other.jar = new Map(this.jar); return other; }
  dropAccess() { this.jar.delete("comandiva_tv_access"); }
}

/** Master de mentira: responde como as rotas `kitchenDevice.*` dele. O contrato real é conferido com os dois no ar. */
const master = { up: true, nextId: Math.floor(Date.now() / 1000) % 1_000_000_000, requests: new Map<number, { status: string; deviceId?: number }>(), revoked: new Set<number>(), reused: [] as number[] };
const answers: Record<string, (input: Record<string, number>) => unknown> = {
  requestPairing: () => { const requestId = ++master.nextId; master.requests.set(requestId, { status: "pending" }); return { requestId, code: "ABCD2345", expiresAt: Date.now() + 600_000 }; },
  pairingStatus: ({ requestId }) => { const found = master.requests.get(requestId)!; return found.status === "approved" ? { status: "approved", deviceId: found.deviceId, deviceName: "TV Teste" } : { status: found.status }; },
  check: ({ deviceId }) => ({ active: !master.revoked.has(deviceId) }),
  reportReuse: ({ deviceId }) => { master.reused.push(deviceId); return { success: true }; },
};
vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
  if (!master.up) throw new Error("fora do ar");
  const name = String(url).split("kitchenDevice.")[1];
  return new Response(JSON.stringify({ result: { data: answers[name](JSON.parse(String(init.body))) } }), { status: 200 });
});
ENV.saasCoreUrl = "https://master.teste"; ENV.saasCoreApiKey = "chave-ficticia";

describe.skipIf(!process.env.DATABASE_URL)("TV da cozinha com identidade própria (banco real)", () => {
  const db = async () => (await getDb())!;
  const orderIds: number[] = []; const deviceIds: number[] = [];
  let sequence = 0;
  const lastRequest = () => [...master.requests.keys()].at(-1)!;

  async function pairedTv() {
    const tv = new Browser();
    await tv.api.kitchenDevice.requestCode();
    const deviceId = ++master.nextId; deviceIds.push(deviceId);
    master.requests.set(lastRequest(), { status: "approved", deviceId });
    expect(await tv.api.kitchenDevice.pairingStatus()).toEqual({ status: "approved" });
    expect(await tv.api.kitchenDevice.connect()).toEqual({ state: "active", deviceName: "TV Teste" });
    return { tv, deviceId };
  }
  async function insertOrder(values: Partial<typeof orders.$inferInsert> = {}) {
    const now = Date.now();
    const [result] = await (await db()).insert(orders).values({ publicCode: `KD${String(now).slice(-7)}-${sequence++}`, customerId: 999998, customerName: "Mariana Souza Lima", customerPhone: "88999990000", fulfillmentType: "PICKUP", status: "PREPARING", paymentMethod: "CASH", subtotalCents: 4321, totalCents: 4321, acceptedAt: now, preparingAt: now, createdAt: now, updatedAt: now, ...values } as typeof orders.$inferInsert);
    orderIds.push(result.insertId);
    await (await db()).insert(orderItems).values({ orderId: result.insertId, productName: "X-Teste", quantity: 2, unitPriceCents: 2160, lineTotalCents: 4321, productId: 1, note: "sem cebola", createdAt: now } as typeof orderItems.$inferInsert);
    return result.insertId;
  }

  beforeEach(() => { master.up = true; license.kitchenTv = { allowed: true, mode: "BOTH" }; clearKitchenDeviceCaches(); clearRateLimit("kitchen-pairing:10.0.0.9"); });
  afterAll(async () => {
    const conn = await db();
    if (orderIds.length) await conn.delete(orders).where(inArray(orders.id, orderIds));
    if (deviceIds.length) await conn.delete(kitchenDevices).where(inArray(kitchenDevices.id, deviceIds));
    await conn.delete(kitchenPairings);
  });

  it("sem autorização não há dado nenhum, só a tela do código", async () => {
    const tv = new Browser();
    expect(await tv.api.kitchenDevice.connect()).toEqual({ state: "pair", revoked: false });
    await expect(tv.api.kitchenDevice.queue()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(tv.api.kitchenDevice.markReady({ orderId: 1 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(await tv.api.kitchenDevice.requestCode()).toEqual({ code: "ABCD2345", expiresInMs: expect.any(Number) });
    expect(await tv.api.kitchenDevice.pairingStatus()).toEqual({ status: "pending" });
    await expect(tv.api.kitchenDevice.queue()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("vincula, guarda só o hash da credencial e protege os cookies", async () => {
    const { tv, deviceId } = await pairedTv();
    const rows = await (await db()).select().from(kitchenDeviceSessions).where(eq(kitchenDeviceSessions.deviceId, deviceId));
    for (const name of ["comandiva_tv_access", "comandiva_tv_refresh"]) {
      expect(JSON.stringify(rows)).not.toContain(tv.jar.get(name));
      expect(tv.options.get(name)).toMatchObject({ httpOnly: true, secure: true, sameSite: "strict", path: "/api" });
    }
    expect(tv.options.get("comandiva_tv_refresh")!.maxAge).toBeGreaterThan(30 * 86_400_000);
  });

  it("ver o código não basta: outro navegador não resgata, e o pedido usado não serve de novo", async () => {
    const { tv } = await pairedTv();
    const spy = new Browser();
    expect(await spy.api.kitchenDevice.pairingStatus()).toEqual({ status: "none" });
    spy.jar.set("comandiva_tv_pairing", "chute-qualquer");
    expect(await spy.api.kitchenDevice.pairingStatus()).toEqual({ status: "none" });
    const thief = new Browser();
    thief.jar.set("comandiva_tv_pairing", tv.jar.get("comandiva_tv_pairing")!);
    clearKitchenDeviceCaches();
    expect(await thief.api.kitchenDevice.pairingStatus()).toEqual({ status: "none" });
    expect(thief.jar.has("comandiva_tv_access")).toBe(false);
  });

  it("resposta da vinculação perdida: a mesma TV consegue buscar de novo", async () => {
    const tv = new Browser();
    await tv.api.kitchenDevice.requestCode();
    const deviceId = ++master.nextId; deviceIds.push(deviceId);
    master.requests.set(lastRequest(), { status: "approved", deviceId });
    await tv.copy().api.kitchenDevice.pairingStatus();
    expect(await tv.api.kitchenDevice.pairingStatus()).toEqual({ status: "approved" });
    expect((await tv.api.kitchenDevice.connect()).state).toBe("active");
  });

  it("a fila da TV não leva telefone, valores nem nome completo", async () => {
    const { tv } = await pairedTv();
    const id = await insertOrder();
    const pending = await insertOrder({ status: "PENDING" });
    const cancelled = await insertOrder({ status: "CANCELLED", cancelledAt: Date.now() });
    const result = await tv.api.kitchenDevice.queue();
    const order = result.orders.find(row => row.id === id)!;
    expect(order).toMatchObject({ customerName: "Mariana", items: [{ productName: "X-Teste", quantity: 2, note: "sem cebola" }] });
    expect(result.orders.some(row => row.id === pending)).toBe(false);
    expect(result.recentCancellations.find(row => row.id === cancelled)?.customerName).toBe("Mariana");
    expect(JSON.stringify(result)).not.toMatch(/88999990000|Souza|4321|publicCode|Phone|Cents/);
  });

  it("marca pronto e desfaz com a identidade da TV, sem repetir efeito", async () => {
    const { tv, deviceId } = await pairedTv();
    const id = await insertOrder();
    const both = await Promise.all([tv.api.kitchenDevice.markReady({ orderId: id }), tv.api.kitchenDevice.markReady({ orderId: id })]);
    expect(both.map(result => result.alreadyReady).sort()).toEqual([false, true]);
    expect((await tv.api.kitchenDevice.queue()).orders.some(row => row.id === id)).toBe(false);
    await tv.api.kitchenDevice.undoReady({ orderId: id });
    expect((await tv.api.kitchenDevice.queue()).orders.some(row => row.id === id)).toBe(true);
    const logs = await (await db()).select().from(orderChangeLogs).where(eq(orderChangeLogs.orderId, id));
    expect(logs.map(log => [log.changeType, log.changedByUserId, log.details])).toEqual([["KITCHEN_READY", null, '{"tv":"TV Teste"}'], ["KITCHEN_READY_UNDONE", null, '{"tv":"TV Teste"}']]);
    expect(deviceId).toBeGreaterThan(0);

    await expect(tv.api.kitchenDevice.markReady({ orderId: 2_000_000_000 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(tv.api.kitchenDevice.markReady({ orderId: await insertOrder({ status: "PENDING" }) })).rejects.toThrow(/ainda não foi aceito/);
    await expect(tv.api.kitchenDevice.markReady({ orderId: await insertOrder({ status: "CANCELLED" }) })).rejects.toThrow(/cancelado/);
    expect(await tv.api.kitchenDevice.markReady({ orderId: await insertOrder({ status: "COMPLETED" }) })).toMatchObject({ alreadyReady: true });
  });

  it("ESCALADA: a TV não abre rota da equipe nem do admin, e não aceita identidade enviada", async () => {
    const { tv } = await pairedTv();
    const id = await insertOrder();
    for (const attempt of [() => tv.api.admin.operationalSnapshot(), () => tv.api.admin.markOrderReady({ orderId: id }), () => tv.api.admin.mySnapshot(), () => tv.api.admin.updateOrderStatus({ orderId: id, status: "CANCELLED", expectedStatus: "PREPARING" })]) await expect(attempt()).rejects.toThrow();
    expect(await tv.api.auth.me()).toBeNull();
    await expect(tv.api.kitchenDevice.markReady({ orderId: id, deviceId: 1 } as { orderId: number })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const forged = tv.copy(); forged.jar.set("comandiva_tv_access", `${tv.jar.get("comandiva_tv_access")!.slice(0, -2)}xx`);
    await expect(forged.api.kitchenDevice.queue()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("reabrir depois de o acesso vencer renova sem pedir código, e a renovação gira", async () => {
    const { tv } = await pairedTv();
    const before = tv.jar.get("comandiva_tv_refresh");
    tv.dropAccess();
    expect((await tv.api.kitchenDevice.connect()).state).toBe("active");
    expect(tv.jar.get("comandiva_tv_refresh")).not.toBe(before);
    await tv.api.kitchenDevice.queue();
    const rotated = tv.jar.get("comandiva_tv_refresh");
    await tv.api.kitchenDevice.connect();
    expect(tv.jar.get("comandiva_tv_refresh")).toBe(rotated); // acesso novo: não gira à toa
  });

  it("renovações simultâneas ou com a resposta perdida não derrubam a TV", async () => {
    const { tv, deviceId } = await pairedTv();
    tv.dropAccess();
    const [x, y] = [tv.copy(), tv.copy()];
    expect((await Promise.all([x.api.kitchenDevice.connect(), y.api.kitchenDevice.connect()])).map(result => result.state)).toEqual(["active", "active"]);
    // Ninguém usou as credenciais novas; muito depois, a TV volta com a antiga (a resposta se perdeu na queda).
    await (await db()).update(kitchenDeviceSessions).set({ replacedAt: Date.now() - REUSE_GRACE_MS - 60_000 }).where(eq(kitchenDeviceSessions.deviceId, deviceId));
    expect((await tv.api.kitchenDevice.connect()).state).toBe("active");
  });

  it("CÓPIA: renovação aposentada reaparece com a nova em uso: revoga o aparelho e avisa o Master", async () => {
    const { tv, deviceId } = await pairedTv();
    tv.dropAccess();
    const copied = tv.copy();
    await tv.api.kitchenDevice.connect();
    await tv.api.kitchenDevice.queue();
    const rows = await (await db()).select().from(kitchenDeviceSessions).where(eq(kitchenDeviceSessions.deviceId, deviceId));
    const retired = rows.find(row => row.replacedAt)!;
    await (await db()).update(kitchenDeviceSessions).set({ replacedAt: Date.now() - REUSE_GRACE_MS - 1000 }).where(eq(kitchenDeviceSessions.id, retired.id));
    expect(await copied.api.kitchenDevice.connect()).toEqual({ state: "pair", revoked: true });
    expect(master.reused).toContain(deviceId);
    await expect(tv.api.kitchenDevice.queue()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("revogada no Master: perde a leitura, a ação e a renovação; o Master cair não devolve o acesso", async () => {
    const { tv, deviceId } = await pairedTv();
    const id = await insertOrder();
    master.revoked.add(deviceId); clearKitchenDeviceCaches();
    await expect(tv.api.kitchenDevice.queue()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    master.up = false; clearKitchenDeviceCaches();
    await expect(tv.api.kitchenDevice.markReady({ orderId: id })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    tv.dropAccess();
    expect(await tv.api.kitchenDevice.connect()).toEqual({ state: "pair", revoked: true });
    expect(tv.jar.has("comandiva_tv_refresh")).toBe(false);
  });

  it("Master fora do ar: a cozinha continua; só o código novo fica indisponível", async () => {
    const { tv } = await pairedTv();
    master.up = false; clearKitchenDeviceCaches();
    await expect(tv.api.kitchenDevice.queue()).resolves.toBeDefined();
    await expect(new Browser().api.kitchenDevice.requestCode()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  });

  it("TV não liberada: recusa os dados mas mantém o vínculo, e volta quando for liberada", async () => {
    const { tv } = await pairedTv();
    for (const kitchenTv of [{ allowed: false, mode: "BOTH" as const }, { allowed: true, mode: "PRINT" as const }]) {
      license.kitchenTv = kitchenTv;
      await expect(tv.api.kitchenDevice.queue()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(new Browser().api.kitchenDevice.requestCode()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect((await tv.api.kitchenDevice.connect()).state).toBe("active");
    }
    license.kitchenTv = { allowed: true, mode: "TV" };
    await expect(tv.api.kitchenDevice.queue()).resolves.toBeDefined();
  });
});
