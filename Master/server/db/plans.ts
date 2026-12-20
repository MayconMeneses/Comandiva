import { and, eq, inArray, sql } from "drizzle-orm";
import { cached, getDb, PLANS_CACHE_TTL_MS } from "./client";
import { features, planFeatures, planLimits, plans } from "../../drizzle/schema";

export async function getPlanByKey(key: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [plan] = await db.select().from(plans).where(eq(plans.key, key)).limit(1);
  return plan;
}

export async function getPlanById(id: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [plan] = await db.select().from(plans).where(eq(plans.id, id)).limit(1);
  return plan;
}

export async function getFeatureById(featureId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [feature] = await db.select().from(features).where(eq(features.featureId, featureId)).limit(1);
  return feature;
}

export async function listAllFeatures() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(features);
}

/** Todos os planos, cada um já com sua lista de featureIds e limites — pronto pra exibir/comparar. */
export async function listPlansWithFeaturesAndLimits() {
  const db = await getDb();
  if (!db) return [];
  const allPlans = await db.select().from(plans).orderBy(plans.position);
  if (!allPlans.length) return [];
  const planIds = allPlans.map(plan => plan.id);
  const [allPlanFeatures, allPlanLimits] = await Promise.all([
    db.select().from(planFeatures).where(inArray(planFeatures.planId, planIds)),
    db.select().from(planLimits).where(inArray(planLimits.planId, planIds)),
  ]);
  return allPlans.map(plan => ({
    ...plan,
    features: allPlanFeatures.filter(row => row.planId === plan.id).map(row => row.featureId),
    limits: Object.fromEntries(allPlanLimits.filter(row => row.planId === plan.id).map(row => [row.resourceKey, row.limitValue])),
  }));
}

/**
 * Mesmos dados de `listPlansWithFeaturesAndLimits`, com cache de 30s — pros
 * dois consumidores de alto volume: o sync de licença (`routers/sync.ts`,
 * chamado periodicamente por CADA restaurante-cliente) e a página pública de
 * planos (`routers/public.ts`, todo visitante do site comercial). Planos
 * mudam raramente (edição manual no Painel Master) — 30s de atraso pra esses
 * dois consumidores é imperceptível. A tela de edição do Painel Master
 * (`routers/masterPanel/plans.ts`) e a rota de operador (`routers/plans.ts`)
 * continuam chamando a versão sem cache direto, de propósito: quem acabou de
 * editar um plano precisa ver o resultado na hora, não depois de até 30s.
 */
export const listPlansWithFeaturesAndLimitsCached = cached(PLANS_CACHE_TTL_MS, listPlansWithFeaturesAndLimits);

/** id informado = UPDATE (key não é alterada); sem id = INSERT (key obrigatório, validado no router). */
export async function savePlan(input: {
  id?: number;
  key?: string;
  /** Só na criação: sistema do plano novo (o de um plano existente nunca muda). */
  systemKey?: string;
  name: string;
  priceCents: number;
  currency?: string;
  position: number;
  active: boolean;
  /** undefined = não mexe; null = manutenção inclusa no plano. */
  maintenanceCents?: number | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const now = Date.now();
  const values = {
    name: input.name.trim(),
    priceCents: input.priceCents,
    currency: input.currency?.trim() || "BRL",
    position: input.position,
    active: input.active,
    ...(input.maintenanceCents !== undefined ? { maintenanceCents: input.maintenanceCents } : {}),
    updatedAt: now,
  };
  if (input.id) {
    await db.update(plans).set(values).where(eq(plans.id, input.id));
    return { id: input.id };
  }
  if (!input.key) throw new Error("key é obrigatório para criar um novo plano");
  const result = await db.insert(plans).values({ ...values, key: input.key, systemKey: input.systemKey ?? "comandiva", createdAt: now });
  return { id: Number(result[0].insertId) };
}

/**
 * Plano base das lojas do Tecnocel: o valor de cada loja fica no cadastro dela (monthlyPriceCents), não no plano. A
 * assinatura precisa de um plano, então todas as lojas usam este, criado na primeira vez com preço zero e na próxima
 * posição livre (a posição é única entre todos os planos).
 */
export const TECNOCEL_BASE_PLAN_KEY = "tecnocel";

export async function ensureTecnocelBasePlan() {
  const existing = await getPlanByKey(TECNOCEL_BASE_PLAN_KEY);
  if (existing) return existing;
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [row] = await db.select({ max: sql<number>`coalesce(max(${plans.position}), 0)` }).from(plans);
  try {
    await savePlan({ key: TECNOCEL_BASE_PLAN_KEY, systemKey: "tecnocel", name: "Tecnocel (valor por loja)", priceCents: 0, position: Number(row?.max ?? 0) + 1, active: true });
  } catch (error) {
    // Dois cadastros ao mesmo tempo: o outro criou primeiro; vale o dele.
    const created = await getPlanByKey(TECNOCEL_BASE_PLAN_KEY);
    if (created) return created;
    throw error;
  }
  const plan = await getPlanByKey(TECNOCEL_BASE_PLAN_KEY);
  if (!plan) throw new Error("Não foi possível criar o plano base do Tecnocel.");
  return plan;
}

/** featureId é a PK — cria a feature se não existir, ou atualiza nome/descrição/categoria se já existir. */
export async function saveFeature(input: { featureId: string; name: string; description?: string; category?: string; systemKey?: string }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const now = Date.now();
  const featureId = input.featureId.trim();
  const values = { name: input.name.trim(), description: input.description?.trim() || null, category: input.category?.trim() || null, updatedAt: now };
  // O sistema só é gravado na criação; atualizar um recurso existente nunca o muda de sistema.
  await db.insert(features).values({ featureId, ...values, systemKey: input.systemKey ?? "comandiva", createdAt: now }).onDuplicateKeyUpdate({ set: values });
  return { featureId };
}

/** Liga/desliga uma feature pra um plano (linha da junção plan_features). */
export async function setPlanFeature(planId: number, featureId: string, enabled: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  if (enabled) {
    const [existing] = await db.select().from(planFeatures).where(and(eq(planFeatures.planId, planId), eq(planFeatures.featureId, featureId))).limit(1);
    if (!existing) await db.insert(planFeatures).values({ planId, featureId, createdAt: Date.now() });
  } else {
    await db.delete(planFeatures).where(and(eq(planFeatures.planId, planId), eq(planFeatures.featureId, featureId)));
  }
  return { success: true };
}

/** Upsert de limite por plano+recurso. limitValue null = ilimitado (definido explicitamente, não "sem linha"). */
export async function setPlanLimit(planId: number, resourceKey: string, limitValue: number | null) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const now = Date.now();
  await db
    .insert(planLimits)
    .values({ planId, resourceKey, limitValue, createdAt: now, updatedAt: now })
    .onDuplicateKeyUpdate({ set: { limitValue, updatedAt: now } });
  return { success: true };
}
