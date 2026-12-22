import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { features, planFeatures, plans, restaurantKitchenSettings, restaurants, subscriptions } from "../drizzle/schema";
import { getDb } from "./db/client";
import { getKitchenTvForPanel, saveKitchenTv } from "./db/kitchenTv";
import { computeSnapshotForRestaurant } from "./db/subscriptions";

/** Gravação, auditoria e snapshot da cozinha contra um MySQL de verdade. Só roda com DATABASE_URL (banco descartável). */
describe.skipIf(!process.env.DATABASE_URL)("cozinha na TV: banco de verdade", () => {
  const actor = { id: 1, label: "dono@teste.local" };
  const tag = `kt${Date.now()}`;
  let restaurantId = 0; let basic = 0; let pro = 0; let createdFeature = false;

  beforeAll(async () => {
    const db = (await getDb())!; const now = Date.now();
    const [feature] = await db.select().from(features).where(eq(features.featureId, "kitchen")).limit(1);
    if (!feature) { await db.insert(features).values({ featureId: "kitchen", name: "Cozinha", createdAt: now, updatedAt: now }); createdFeature = true; }
    const plan = async (suffix: string, position: number) => (await db.insert(plans).values({ key: `${tag}${suffix}`, name: `Teste ${suffix}`, priceCents: 100, position, createdAt: now, updatedAt: now }).$returningId())[0]!.id;
    basic = await plan("a", 901); pro = await plan("b", 902);
    await db.insert(planFeatures).values({ planId: pro, featureId: "kitchen", createdAt: now });
    restaurantId = (await db.insert(restaurants).values({ name: tag, apiKeyHash: tag, apiKeyPrefix: "teste", status: "active", systemKey: "comandiva", createdAt: now, updatedAt: now }).$returningId())[0]!.id;
    await db.insert(subscriptions).values({ restaurantId, planId: pro, status: "active", startedAt: now, currentPeriodStart: now, currentPeriodEnd: now + 86_400_000, createdAt: now, updatedAt: now });
  });

  afterAll(async () => {
    const db = (await getDb())!;
    // A auditoria fica: o banco recusa apagar registros dela.
    await db.delete(restaurantKitchenSettings).where(eq(restaurantKitchenSettings.restaurantId, restaurantId));
    await db.delete(subscriptions).where(eq(subscriptions.restaurantId, restaurantId));
    await db.delete(restaurants).where(eq(restaurants.id, restaurantId));
    await db.delete(planFeatures).where(eq(planFeatures.planId, pro));
    for (const id of [basic, pro]) await db.delete(plans).where(eq(plans.id, id));
    if (createdFeature) await db.delete(features).where(eq(features.featureId, "kitchen"));
  });

  const effective = async () => (await computeSnapshotForRestaurant(restaurantId)).kitchenTv;
  const usePlan = async (planId: number) => { await (await getDb())!.update(subscriptions).set({ planId }).where(eq(subscriptions.restaurantId, restaurantId)); };

  it("autoriza, revoga guardando a modalidade, e a exceção libera e retira a cozinha do plano sem ela", async () => {
    expect(await effective()).toEqual({ allowed: false, mode: "PRINT" });

    expect(await saveKitchenTv({ restaurantId, change: { authorized: true, mode: "TV" }, actor })).toEqual({ ok: true, changed: true });
    expect(await effective()).toEqual({ allowed: true, mode: "TV" });
    expect(await saveKitchenTv({ restaurantId, change: { authorized: true, mode: "TV" }, actor })).toEqual({ ok: true, changed: false });
    await saveKitchenTv({ restaurantId, change: { authorized: true, mode: "BOTH" }, actor });

    // Caiu para um plano sem cozinha: vale "só impressora" e a escolha continua gravada.
    await usePlan(basic);
    expect(await effective()).toEqual({ allowed: false, mode: "PRINT" });
    expect((await getKitchenTvForPanel(restaurantId)).settings.mode).toBe("BOTH");
    expect((await computeSnapshotForRestaurant(restaurantId)).features).not.toContain("kitchen");

    expect(await saveKitchenTv({ restaurantId, change: { authorized: true, mode: "BOTH", justification: "curta" }, actor })).toEqual({ ok: false, reason: "justification_required" });
    await saveKitchenTv({ restaurantId, change: { authorized: true, mode: "BOTH", justification: "Cliente piloto da cozinha" }, actor });
    const exception = await computeSnapshotForRestaurant(restaurantId);
    expect(exception.kitchenTv).toEqual({ allowed: true, mode: "BOTH" });
    expect(exception.features).toContain("kitchen");
    expect(exception.lockedFeatures).not.toHaveProperty("kitchen");

    await saveKitchenTv({ restaurantId, change: { authorized: false }, actor });
    const revoked = await computeSnapshotForRestaurant(restaurantId);
    expect(revoked.kitchenTv).toEqual({ allowed: false, mode: "PRINT" });
    expect(revoked.features).not.toContain("kitchen");

    const panel = await getKitchenTvForPanel(restaurantId);
    expect(panel.settings).toMatchObject({ tvAuthorized: false, mode: "BOTH" });
    expect(panel.history.map(entry => entry.action)).toEqual(["kitchen_tv.revoked", "kitchen_tv.exception_granted", "kitchen_tv.mode_changed", "kitchen_tv.authorized"]);
  });

  it("duas gravações ao mesmo tempo no primeiro uso não quebram", async () => {
    await (await getDb())!.delete(restaurantKitchenSettings).where(eq(restaurantKitchenSettings.restaurantId, restaurantId));
    await usePlan(pro);
    const results = await Promise.all((["TV", "BOTH"] as const).map(mode => saveKitchenTv({ restaurantId, change: { authorized: true, mode }, actor })));
    expect(results).toEqual([{ ok: true, changed: true }, { ok: true, changed: true }]);
  });
});
