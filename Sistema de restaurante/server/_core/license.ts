import { z } from "zod";
import { getLocalUsageCounts, getOrCreateLicenseCache, upsertLicenseCache } from "../db";
import { cached } from "../db/client";
import { ENV } from "./env";
import { KITCHEN_MODES, type KitchenTv } from "../../shared/kitchenTv";

export const FEATURE_IDS = [
  "tables_qr",
  "call_waiter",
  "request_bill",
  "extra_rounds",
  "commands",
  "reservations",
  "promotions",
  "events",
  "kitchen",
  "team_app",
  "audit",
  "reports_complete",
  "reports_advanced",
  "advanced_team",
  "custom_theme",
  "offline_resilience",
  "orders_panel",
  "order_history",
] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];

export type LicenseSnapshot = {
  planKey: string;
  planName: string;
  status: string;
  features: FeatureId[];
  limits: Record<string, number | null>;
  lockedFeatures: Record<string, { requiredPlanKey: string; requiredPlanName: string }>;
  currentPeriodEnd: number | null;
  syncedAt: number;
  lastSyncOk: boolean;
  // Downgrade agendado (self-service) — só informativo pra UI ("Meu Plano"
  // avisa o que vai mudar e quando); nunca usado pra decidir acesso agora
  // (features/limits acima já refletem o plano ATUAL, que continua valendo
  // até currentPeriodEnd).
  scheduledPlanKey: string | null;
  scheduledPlanName: string | null;
  // TV da cozinha liberada e modalidade em vigor, definidas no Master por
  // restaurante (não é recurso do plano, por isso fica fora de features).
  kitchenTv: KitchenTv;
};

/** Sem autorização conhecida: TV fechada e comprovante no aceite, como sempre foi. */
const KITCHEN_TV_CLOSED: KitchenTv = { allowed: false, mode: "PRINT" };

// Usado quando a camada de licenciamento está desligada (env vars em branco)
// ou quando ainda não existe nenhuma sincronização no cache local — nunca
// bloqueamos por falta de configuração/infra da própria camada de plano.
const PERMISSIVE_DEFAULT: LicenseSnapshot = {
  planKey: "unconfigured",
  planName: "Sem licenciamento configurado",
  status: "unconfigured",
  features: [...FEATURE_IDS],
  limits: {},
  lockedFeatures: {},
  currentPeriodEnd: null,
  syncedAt: 0,
  lastSyncOk: false,
  scheduledPlanKey: null,
  scheduledPlanName: null,
  kitchenTv: { allowed: true, mode: "BOTH" },
};

function buildSnapshot(row: Awaited<ReturnType<typeof getOrCreateLicenseCache>>): LicenseSnapshot {
  // `!row.lastSyncOk` cobre o caso "linha existe mas nunca sincronizou de
  // verdade ainda" (acabou de ser criada por getOrCreateLicenseCache, com
  // featuresJson: "[]") — sem isso, um boot novo (ou logo após configurar
  // SAAS_CORE_URL pela primeira vez) bloqueava todo recurso pago por até
  // LICENSE_SYNC_INTERVAL_MS, o oposto do fail-open documentado acima.
  // upsertLicenseCache só grava lastSyncOk:true numa sincronização bem
  // sucedida e nunca volta pra false depois — então essa checagem não afeta
  // o caso de uma falha passageira após já ter sincronizado uma vez.
  // Exceção: a TV da cozinha depende de autorização, então com o Master
  // configurado ela só abre depois de uma sincronização que a libere.
  if (!row || !row.lastSyncOk) return ENV.saasCoreUrl && ENV.saasCoreApiKey ? { ...PERMISSIVE_DEFAULT, kitchenTv: KITCHEN_TV_CLOSED } : PERMISSIVE_DEFAULT;
  return {
    planKey: row.planKey,
    planName: row.planName,
    status: row.status,
    features: JSON.parse(row.featuresJson ?? "[]"),
    limits: JSON.parse(row.limitsJson ?? "{}"),
    lockedFeatures: JSON.parse(row.lockedFeaturesJson ?? "{}"),
    currentPeriodEnd: row.currentPeriodEnd,
    syncedAt: row.syncedAt ?? 0,
    lastSyncOk: row.lastSyncOk,
    scheduledPlanKey: row.scheduledPlanKey ?? null,
    scheduledPlanName: row.scheduledPlanName ?? null,
    kitchenTv: row.kitchenTvJson ? JSON.parse(row.kitchenTvJson) : KITCHEN_TV_CLOSED,
  };
}

/** Sem cache — usada logo após forçar uma sincronização, onde o estado tem que refletir o resultado exato dessa sincronização, não um valor de alguns segundos atrás. */
async function getFreshLicenseSnapshot(): Promise<LicenseSnapshot> {
  return buildSnapshot(await getOrCreateLicenseCache());
}

// Lida em `featureProcedure`/`requireFeature` a cada chamada de rota com
// recurso pago (ex.: ações de mesa via QR Code) — o cache local só é
// atualizado a cada `LICENSE_SYNC_INTERVAL_MS` (minutos) de qualquer forma,
// então alguns segundos de cache aqui não trocam nenhum comportamento visível
// e eliminam um SELECT do MySQL por requisição.
const getCachedLicenseSnapshot = cached(5_000, getFreshLicenseSnapshot);

export async function getLicenseSnapshot(): Promise<LicenseSnapshot> {
  return getCachedLicenseSnapshot();
}

export async function getLicenseUsage() {
  return getLocalUsageCounts();
}

// Valida a resposta do saas-core em runtime (auditoria V-12) — os dois
// serviços são independentes, com CI isolado e nenhum contrato de tipo
// compartilhado, então um `as {...}` cru aceitava qualquer formato sem
// erro imediato, só quebrando depois num request completamente diferente
// (ex.: `snapshot.features.includes()` sobre algo que não é array). Um
// formato inesperado agora cai no mesmo catch abaixo — fail-open pro
// último cache bom conhecido, igual qualquer outra falha de sincronização.
const syncSnapshotResponseSchema = z.object({
  result: z.object({
    data: z.object({
      planKey: z.string(),
      planName: z.string(),
      status: z.string(),
      features: z.array(z.string()),
      limits: z.record(z.string(), z.number().nullable()),
      lockedFeatures: z.record(z.string(), z.object({ requiredPlanKey: z.string(), requiredPlanName: z.string() })),
      currentPeriodEnd: z.number(),
      scheduledPlanKey: z.string().nullable(),
      scheduledPlanName: z.string().nullable(),
      // Ausente num Master antigo. Um valor desconhecido fecha a TV, mas não
      // pode derrubar a sincronização do plano inteiro.
      kitchenTv: z.object({ allowed: z.boolean(), mode: z.enum(KITCHEN_MODES) }).nullish().catch(null),
    }),
  }),
});

async function syncLicenseOnce(): Promise<void> {
  if (!ENV.saasCoreUrl || !ENV.saasCoreApiKey) return; // camada desligada de propósito
  try {
    const response = await fetch(`${ENV.saasCoreUrl.replace(/\/+$/, "")}/api/trpc/sync.mySnapshot`, {
      headers: { Authorization: `Bearer ${ENV.saasCoreApiKey}` },
    });
    if (!response.ok) throw new Error(`saas-core respondeu ${response.status}`);
    const snapshot = syncSnapshotResponseSchema.parse(await response.json()).result.data;
    await upsertLicenseCache({
      planKey: snapshot.planKey,
      planName: snapshot.planName,
      status: snapshot.status,
      featuresJson: JSON.stringify(snapshot.features),
      limitsJson: JSON.stringify(snapshot.limits),
      lockedFeaturesJson: JSON.stringify(snapshot.lockedFeatures),
      currentPeriodEnd: snapshot.currentPeriodEnd,
      syncedAt: Date.now(),
      scheduledPlanKey: snapshot.scheduledPlanKey ?? null,
      scheduledPlanName: snapshot.scheduledPlanName ?? null,
      kitchenTvJson: snapshot.kitchenTv ? JSON.stringify(snapshot.kitchenTv) : null,
    });
  } catch (error) {
    // Best-effort: nunca apaga/reseta o cache — é assim que o fail-open
    // acontece (mantém o último estado bom conhecido).
    console.warn("[license] Falha ao sincronizar com saas-core — mantendo último estado conhecido:", error);
  }
}

export async function forceSyncLicense(): Promise<LicenseSnapshot> {
  await syncLicenseOnce();
  return getFreshLicenseSnapshot();
}

export type PlanCatalogEntry = {
  key: string;
  name: string;
  priceCents: number;
  currency: string;
  position: number;
  features: FeatureId[];
  limits: Record<string, number | null>;
};

/**
 * Catálogo de todos os planos (não só o atual) — buscado sob demanda (sem
 * cache local, ao contrário do snapshot acima) porque só é usado quando o
 * admin abre a tela "Meu Plano", tráfego baixo demais pra justificar cache.
 */
export async function fetchPlanCatalog(): Promise<PlanCatalogEntry[]> {
  if (!ENV.saasCoreUrl || !ENV.saasCoreApiKey) return [];
  try {
    const response = await fetch(`${ENV.saasCoreUrl.replace(/\/+$/, "")}/api/trpc/sync.plans`, {
      headers: { Authorization: `Bearer ${ENV.saasCoreApiKey}` },
    });
    if (!response.ok) return [];
    const body = (await response.json()) as { result: { data: PlanCatalogEntry[] } };
    return body.result.data;
  } catch (error) {
    console.warn("[license] Falha ao buscar catálogo de planos:", error);
    return [];
  }
}

if (ENV.saasCoreUrl && ENV.saasCoreApiKey) {
  void syncLicenseOnce();
  setInterval(() => void syncLicenseOnce(), ENV.licenseSyncIntervalMs).unref();
}
