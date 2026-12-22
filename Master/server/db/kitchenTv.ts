import { and, desc, eq, like } from "drizzle-orm";
import { planFeatures, platformAuditLog, restaurantKitchenSettings, restaurants, subscriptions } from "../../drizzle/schema";
import { DEFAULT_KITCHEN_SETTINGS, JUSTIFICATION_MIN, type KitchenMode, type KitchenSettingsState } from "../../shared/kitchenTv";
import { recordPlatformAuditLog } from "./auditLog";
import { getDb, type DbOrTx } from "./client";

export const KITCHEN_FEATURE = "kitchen";

export async function readKitchenSettings(db: DbOrTx, restaurantId: number): Promise<KitchenSettingsState> {
  const [row] = await db.select().from(restaurantKitchenSettings).where(eq(restaurantKitchenSettings.restaurantId, restaurantId)).limit(1);
  return row ? { tvAuthorized: row.tvAuthorized, isException: row.isException, justification: row.justification, mode: row.mode } : DEFAULT_KITCHEN_SETTINGS;
}

async function isPlanEligible(db: DbOrTx, restaurantId: number): Promise<boolean | undefined> {
  const [subscription] = await db.select({ planId: subscriptions.planId }).from(subscriptions).where(eq(subscriptions.restaurantId, restaurantId)).limit(1);
  if (!subscription) return undefined;
  const [included] = await db.select({ id: planFeatures.planId }).from(planFeatures).where(and(eq(planFeatures.planId, subscription.planId), eq(planFeatures.featureId, KITCHEN_FEATURE))).limit(1);
  return Boolean(included);
}

export async function getKitchenTvForPanel(restaurantId: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [settings, planEligible, history] = await Promise.all([
    readKitchenSettings(db, restaurantId),
    isPlanEligible(db, restaurantId),
    db.select({ id: platformAuditLog.id, action: platformAuditLog.action, actorLabel: platformAuditLog.actorLabel, afterJson: platformAuditLog.afterJson, createdAt: platformAuditLog.createdAt })
      .from(platformAuditLog)
      .where(and(eq(platformAuditLog.entityType, "restaurant"), eq(platformAuditLog.entityId, restaurantId), like(platformAuditLog.action, "kitchen_tv.%")))
      .orderBy(desc(platformAuditLog.id))
      .limit(10),
  ]);
  return { settings, planEligible: planEligible ?? false, history };
}

export type KitchenTvChange = { authorized: false } | { authorized: true; mode: KitchenMode; justification?: string };
export type SaveKitchenTvResult = { ok: true; changed: boolean } | { ok: false; reason: "no_subscription" | "justification_required" };

function auditAction(before: KitchenSettingsState, after: KitchenSettingsState): string {
  if (!after.tvAuthorized) return "kitchen_tv.revoked";
  if (after.isException && !(before.tvAuthorized && before.isException)) return "kitchen_tv.exception_granted";
  if (!before.tvAuthorized) return "kitchen_tv.authorized";
  return before.mode !== after.mode ? "kitchen_tv.mode_changed" : "kitchen_tv.updated";
}

/** Grava autorização e modalidade junto com a auditoria, numa transação. Revogar guarda a modalidade escolhida. */
export async function saveKitchenTv(input: { restaurantId: number; change: KitchenTvChange; actor: { id: number; label: string; ip?: string } }): Promise<SaveKitchenTvResult> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const { restaurantId, change, actor } = input;
  return db.transaction(async tx => {
    // Trava o restaurante: a linha de configuração pode ainda não existir para ser travada.
    await tx.select({ id: restaurants.id }).from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1).for("update");
    const before = await readKitchenSettings(tx, restaurantId);
    let after: KitchenSettingsState;
    if (change.authorized) {
      const planEligible = await isPlanEligible(tx, restaurantId);
      if (planEligible === undefined) return { ok: false as const, reason: "no_subscription" as const };
      const justification = change.justification?.trim() || null;
      if (!planEligible && (justification?.length ?? 0) < JUSTIFICATION_MIN) return { ok: false as const, reason: "justification_required" as const };
      after = { tvAuthorized: true, isException: !planEligible, justification: planEligible ? null : justification, mode: change.mode };
    } else {
      after = { ...before, tvAuthorized: false };
    }
    const changed = (Object.keys(after) as Array<keyof KitchenSettingsState>).some(key => after[key] !== before[key]);
    if (!changed) return { ok: true as const, changed: false };

    const now = Date.now();
    const authorship = after.tvAuthorized && !before.tvAuthorized ? { authorizedAt: now, authorizedByAdminId: actor.id } : {};
    const values = { ...after, ...authorship, updatedAt: now };
    await tx.insert(restaurantKitchenSettings).values({ restaurantId, ...values }).onDuplicateKeyUpdate({ set: values });
    await recordPlatformAuditLog({ actorAdminId: actor.id, actorLabel: actor.label, action: auditAction(before, after), entityType: "restaurant", entityId: restaurantId, before, after, ip: actor.ip }, tx);
    return { ok: true as const, changed: true };
  });
}
