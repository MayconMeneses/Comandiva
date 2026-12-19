import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { planKeyValues, restaurantStatusValues, subscriptionStatusValues } from "../../../drizzle/schema";
import {
  createRestaurantWithSubscription,
  getRestaurantDetailForPanel,
  listRestaurantsForPanel,
  markRestaurantDelivered,
  rotateApiKey as rotateApiKeyDb,
  setRestaurantDeploymentUrl,
  setRestaurantStatus,
  updateRestaurantContact,
} from "../../db/restaurants";
import { assignPlan, getSubscriptionForRestaurant, listSubscriptionEventsForRestaurant, updateSubscriptionStatus } from "../../db/subscriptions";
import { recordPlatformAuditLog } from "../../db/auditLog";
import { getPlanByKey } from "../../db/plans";
import { platformAdminProcedureFor, router } from "../../_core/trpc";
import { assertRestaurantAccess, assertSystemAccess, assertSystemAction } from "../../_core/systemAccess";
import { SYSTEM_KEYS } from "../../../shared/systems";
import { assertSafeDeploymentUrl } from "../../_core/urlSafety";
import { triggerRemoteLicenseSync } from "../../_core/remoteLicenseSync";

const restaurantsProcedure = platformAdminProcedureFor("restaurantes");

// updateDeploymentUrl e rotateApiKey valem por controle do deployment do
// restaurante (pra onde vai o token do Modo Suporte; a credencial dele) —
// só "owner" (auditoria 2026-10-10: com a área "restaurantes" sozinha, um
// member trocava a URL por um host dele e rotacionava a chave, e capturava o
// token de handoff quando outra pessoa abrisse o Modo Suporte).
const ownerRestaurantsProcedure = restaurantsProcedure.use(({ ctx, next }) => {
  if (ctx.platformAdmin.role !== "owner") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Só uma conta owner pode alterar o endereço do deployment ou rotacionar a chave de API." });
  }
  return next();
});

export const masterPanelRestaurantsRouter = router({
  create: restaurantsProcedure
    .input(
      z.object({
        name: z.string().trim().min(2).max(160),
        planKey: z.enum(planKeyValues),
        contactName: z.string().trim().max(160).optional(),
        contactEmail: z.string().trim().email().optional(),
        contactPhone: z.string().trim().max(24).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      // Cadastro do Comandiva. A loja do Tecnocel tem cadastro próprio, que chama a instância (tecnocelStores.create).
      assertSystemAccess(ctx.platformAdmin, "comandiva");
      const actor = `platform_admin:${ctx.platformAdmin.email}`;
      const result = await createRestaurantWithSubscription({ ...input, actor });
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.created",
        entityType: "restaurant",
        entityId: result.restaurantId,
        after: { name: input.name, planKey: input.planKey },
        ip: ctx.req.ip,
      });
      return result;
    }),

  list: restaurantsProcedure
    .input(
      z
        .object({
          systemKey: z.enum(SYSTEM_KEYS).optional(),
          status: z.enum(restaurantStatusValues).optional(),
          planKey: z.string().trim().min(1).max(40).optional(),
          includeHidden: z.boolean().optional(),
          page: z.number().int().positive().optional(),
          pageSize: z.number().int().positive().max(200).optional(),
        })
        .optional(),
    )
    .query(({ input, ctx }) => {
      const systemKey = assertSystemAccess(ctx.platformAdmin, input?.systemKey ?? "comandiva");
      return listRestaurantsForPanel({ ...input, systemKey });
    }),

  detail: restaurantsProcedure.input(z.object({ restaurantId: z.number().int().positive() })).query(async ({ input, ctx }) => {
    await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
    const detail = await getRestaurantDetailForPanel(input.restaurantId);
    if (!detail) throw new TRPCError({ code: "NOT_FOUND", message: "Restaurante não encontrado." });
    return detail;
  }),

  subscriptionEvents: restaurantsProcedure
    .input(z.object({ restaurantId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      return listSubscriptionEventsForRestaurant(input.restaurantId);
    }),

  assignPlan: restaurantsProcedure
    .input(z.object({ restaurantId: z.number().int().positive(), planKey: z.string().trim().min(1).max(40) }))
    .mutation(async ({ input, ctx }) => {
      const restaurant = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      const plan = await getPlanByKey(input.planKey);
      if (!plan || plan.systemKey !== restaurant.systemKey) throw new TRPCError({ code: "BAD_REQUEST", message: "Plano não encontrado para o sistema deste cliente." });
      const before = await getSubscriptionForRestaurant(input.restaurantId);
      const actor = `platform_admin:${ctx.platformAdmin.email}`;
      const result = await assignPlan({ restaurantId: input.restaurantId, planKey: input.planKey, actor });
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.plan_changed",
        entityType: "restaurant",
        entityId: input.restaurantId,
        before: { planKey: before?.plan.key },
        after: { planKey: input.planKey },
        ip: ctx.req.ip,
      });
      return result;
    }),

  updateSubscriptionStatus: restaurantsProcedure
    .input(z.object({ restaurantId: z.number().int().positive(), status: z.enum(subscriptionStatusValues) }))
    .mutation(async ({ input, ctx }) => {
      await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      const before = await getSubscriptionForRestaurant(input.restaurantId);
      const actor = `platform_admin:${ctx.platformAdmin.email}`;
      const result = await updateSubscriptionStatus({ restaurantId: input.restaurantId, status: input.status, actor });
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.subscription_status_changed",
        entityType: "restaurant",
        entityId: input.restaurantId,
        before: { status: before?.subscription.status },
        after: { status: input.status },
        ip: ctx.req.ip,
      });
      return result;
    }),

  updateDeploymentUrl: ownerRestaurantsProcedure
    .input(z.object({ restaurantId: z.number().int().positive(), deploymentUrl: z.string().trim().url().max(500).nullable() }))
    .mutation(async ({ input, ctx }) => {
      const before = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      assertSystemAction(before.systemKey, "remoteSync");
      // Toda loja do Tecnocel fica na mesma instância: a URL vem de TECNOCEL_URL no cadastro, nunca digitada aqui.
      if (before.systemKey === "tecnocel") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A URL da loja do Tecnocel vem da configuração do servidor (TECNOCEL_URL) e não muda por aqui." });
      if (input.deploymentUrl) {
        try {
          assertSafeDeploymentUrl(input.deploymentUrl);
        } catch (error) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "URL de deployment inválida." });
        }
      }
      await setRestaurantDeploymentUrl(input.restaurantId, input.deploymentUrl);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.deployment_url_changed",
        entityType: "restaurant",
        entityId: input.restaurantId,
        before: { deploymentUrl: before?.deploymentUrl ?? null },
        after: { deploymentUrl: input.deploymentUrl },
        ip: ctx.req.ip,
      });
      return { success: true };
    }),

  updateContact: restaurantsProcedure
    .input(
      z.object({
        restaurantId: z.number().int().positive(),
        name: z.string().trim().min(2).max(160).optional(),
        contactName: z.string().trim().max(160).optional(),
        contactEmail: z.string().trim().email().optional(),
        contactPhone: z.string().trim().max(24).optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const { restaurantId, ...contactInput } = input;
      const before = await assertRestaurantAccess(ctx.platformAdmin, restaurantId);
      await updateRestaurantContact(restaurantId, contactInput);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.contact_updated",
        entityType: "restaurant",
        entityId: restaurantId,
        before: { name: before?.name, contactName: before?.contactName, contactEmail: before?.contactEmail, contactPhone: before?.contactPhone },
        after: contactInput,
        ip: ctx.req.ip,
      });
      return { success: true };
    }),

  setStatus: restaurantsProcedure
    .input(z.object({ restaurantId: z.number().int().positive(), status: z.enum(restaurantStatusValues) }))
    .mutation(async ({ input, ctx }) => {
      const before = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      const result = await setRestaurantStatus(input.restaurantId, input.status);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.status_changed",
        entityType: "restaurant",
        entityId: input.restaurantId,
        before: { status: before?.status },
        after: { status: input.status },
        ip: ctx.req.ip,
      });
      return result;
    }),

  markDelivered: restaurantsProcedure
    .input(z.object({ restaurantId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const restaurant = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      assertSystemAction(restaurant.systemKey, "delivery");
      const actor = `platform_admin:${ctx.platformAdmin.email}`;
      const result = await markRestaurantDelivered(input.restaurantId, actor);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.marked_delivered",
        entityType: "restaurant",
        entityId: input.restaurantId,
        after: { trialEndsAt: result.trialEndsAt },
        ip: ctx.req.ip,
      });
      return result;
    }),

  rotateApiKey: ownerRestaurantsProcedure
    .input(z.object({ restaurantId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const restaurant = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      // Loja do Tecnocel: a chave nova precisa chegar na instância junto (tecnocelStores.resend), senão a licença quebra.
      if (restaurant.systemKey === "tecnocel") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Na loja do Tecnocel use \"Reenviar cadastro\": ele troca a chave nos dois lados." });
      const result = await rotateApiKeyDb(input.restaurantId);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.api_key_rotated",
        entityType: "restaurant",
        entityId: input.restaurantId,
        ip: ctx.req.ip,
      });
      return result;
    }),

  // Antecipa a sincronização de plano/features do deployment real deste
  // restaurante (em vez de esperar o polling periódico dele) — principalmente
  // útil logo depois de assignPlan/rotateApiKey. Não é o único jeito de
  // sincronizar (o próprio deployment já faz isso sozinho a cada alguns
  // minutos) — só encurta a espera. Falha de rede não é erro fatal, é
  // reportada como resultado (o restaurante pode estar com deployment fora
  // do ar, o que é informação útil por si só).
  forceSyncRemote: restaurantsProcedure
    .input(z.object({ restaurantId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const restaurant = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      assertSystemAction(restaurant.systemKey, "remoteSync");
      if (!restaurant.deploymentUrl) throw new TRPCError({ code: "BAD_REQUEST", message: "Este restaurante ainda não tem uma URL de deployment configurada." });
      const result = await triggerRemoteLicenseSync(restaurant.deploymentUrl);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "restaurant.force_sync_triggered",
        entityType: "restaurant",
        entityId: input.restaurantId,
        after: result,
        ip: ctx.req.ip,
      });
      return result;
    }),
});
