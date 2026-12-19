import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { planKeyValues } from "../../../drizzle/schema";
import { getFeatureById, getPlanById, listAllFeatures, listPlansWithFeaturesAndLimits, saveFeature, savePlan, setPlanFeature, setPlanLimit } from "../../db/plans";
import { assertSystemAccess, type SystemScopedAdmin } from "../../_core/systemAccess";
import { SYSTEM_KEYS, type SystemKey } from "../../../shared/systems";
import { recordPlatformAuditLog } from "../../db/auditLog";
import { platformAdminProcedureFor, router } from "../../_core/trpc";

const plansProcedure = platformAdminProcedureFor("planos");

/*
 * Chaves e posições de plano e ids de recurso são únicos no Master inteiro. Para os sistemas não se atropelarem:
 * o Comandiva só usa as chaves de sempre e posição abaixo de 100; os outros sistemas usam chave e id de recurso
 * começando pelo próprio nome ("tecnocel", "tecnocel.os") e posição a partir de 100.
 */
const OTHER_SYSTEMS_MIN_POSITION = 100;

function bad(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

function assertPlanShape(systemKey: SystemKey, key: string | undefined, position: number) {
  if (systemKey === "comandiva") {
    if (key !== undefined && !(planKeyValues as readonly string[]).includes(key)) bad("Chave de plano inválida para o Comandiva.");
    if (position >= OTHER_SYSTEMS_MIN_POSITION) bad(`A posição dos planos do Comandiva fica abaixo de ${OTHER_SYSTEMS_MIN_POSITION}.`);
    return;
  }
  if (key !== undefined && !key.startsWith(systemKey)) bad(`A chave dos planos do ${systemKey} começa por "${systemKey}".`);
  if (position < OTHER_SYSTEMS_MIN_POSITION) bad(`A posição dos planos deste sistema começa em ${OTHER_SYSTEMS_MIN_POSITION}.`);
}

async function loadPlanForAdmin(admin: SystemScopedAdmin, planId: number) {
  const plan = await getPlanById(planId);
  if (!plan) throw new TRPCError({ code: "NOT_FOUND", message: "Plano não encontrado." });
  return { plan, systemKey: assertSystemAccess(admin, plan.systemKey) };
}

export const masterPanelPlansRouter = router({
  list: plansProcedure.input(z.object({ systemKey: z.enum(SYSTEM_KEYS).optional() }).optional()).query(async ({ input, ctx }) => {
    const systemKey = assertSystemAccess(ctx.platformAdmin, input?.systemKey ?? "comandiva");
    const [allPlans, allFeatures] = await Promise.all([listPlansWithFeaturesAndLimits(), listAllFeatures()]);
    return { plans: allPlans.filter(plan => plan.systemKey === systemKey), features: allFeatures.filter(feature => feature.systemKey === systemKey) };
  }),

  savePlan: plansProcedure
    .input(
      z.object({
        id: z.number().int().positive().optional(),
        key: z.string().trim().regex(/^[a-z0-9_-]{2,40}$/).optional(),
        systemKey: z.enum(SYSTEM_KEYS).optional(),
        name: z.string().trim().min(1).max(80),
        priceCents: z.number().int().nonnegative(),
        currency: z.string().trim().length(3).optional(),
        position: z.number().int().positive(),
        active: z.boolean(),
        maintenanceCents: z.number().int().nonnegative().nullable().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      if (!input.id && !input.key) throw new Error("key é obrigatório para criar um novo plano");
      // Plano existente: vale o sistema gravado nele (nunca o informado); plano novo: o sistema informado.
      const systemKey = input.id ? (await loadPlanForAdmin(ctx.platformAdmin, input.id)).systemKey : assertSystemAccess(ctx.platformAdmin, input.systemKey ?? "comandiva");
      assertPlanShape(systemKey, input.id ? undefined : input.key, input.position);
      const result = await savePlan({ ...input, systemKey });
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "plan.updated",
        entityType: "plan",
        entityId: result.id,
        after: input,
        ip: ctx.req.ip,
      });
      return result;
    }),

  saveFeature: plansProcedure
    .input(
      z.object({
        featureId: z.string().trim().min(1).max(60),
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(500).optional(),
        category: z.string().trim().max(60).optional(),
        systemKey: z.enum(SYSTEM_KEYS).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const existing = await getFeatureById(input.featureId);
      const systemKey = assertSystemAccess(ctx.platformAdmin, existing?.systemKey ?? input.systemKey ?? "comandiva");
      const prefixed = input.featureId.startsWith("tecnocel.");
      if (!existing && (systemKey === "tecnocel") !== prefixed) bad('Recursos do Tecnocel usam o prefixo "tecnocel." e só eles.');
      const result = await saveFeature({ ...input, systemKey });
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "plan.feature_updated",
        entityType: "feature",
        after: input,
        ip: ctx.req.ip,
      });
      return result;
    }),

  setPlanFeature: plansProcedure
    .input(z.object({ planId: z.number().int().positive(), featureId: z.string().trim().min(1).max(60), enabled: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      const { systemKey } = await loadPlanForAdmin(ctx.platformAdmin, input.planId);
      const feature = await getFeatureById(input.featureId);
      if (!feature || feature.systemKey !== systemKey) bad("Recurso não encontrado neste sistema.");
      const result = await setPlanFeature(input.planId, input.featureId, input.enabled);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "plan.feature_toggled",
        entityType: "plan",
        entityId: input.planId,
        after: { featureId: input.featureId, enabled: input.enabled },
        ip: ctx.req.ip,
      });
      return result;
    }),

  setPlanLimit: plansProcedure
    .input(z.object({ planId: z.number().int().positive(), resourceKey: z.string().trim().min(1).max(60), limitValue: z.number().int().nonnegative().nullable() }))
    .mutation(async ({ input, ctx }) => {
      await loadPlanForAdmin(ctx.platformAdmin, input.planId);
      const result = await setPlanLimit(input.planId, input.resourceKey, input.limitValue);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "plan.limit_updated",
        entityType: "plan",
        entityId: input.planId,
        after: { resourceKey: input.resourceKey, limitValue: input.limitValue },
        ip: ctx.req.ip,
      });
      return result;
    }),
});
