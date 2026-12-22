import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { generateApiKey } from "../../_core/apiKey";
import { assertRestaurantAccess, assertSystemAccess } from "../../_core/systemAccess";
import { provisionTecnocelStore, tecnocelBaseUrl, type TecnocelProvisionResult } from "../../_core/tecnocelProvision";
import { releaseTecnocelEmail } from "../../_core/tecnocelReleaseEmail";
import { platformAdminProcedureFor, router } from "../../_core/trpc";
import { deleteTecnocelStoreProcedure } from "./tecnocelDelete";
import { recordPlatformAuditLog } from "../../db/auditLog";
import { ensureTecnocelBasePlan } from "../../db/plans";
import { createRestaurantWithSubscription, setRestaurantApiKey } from "../../db/restaurants";

/**
 * Cadastro de loja do Tecnocel (fase 3 do plano MASTER_LOJAS): o cliente nasce aqui e a loja é criada na instância
 * pelo contrato assinado (tecnocelProvision.ts). "Reenviar" gera chave nova e só a grava aqui depois que o Tecnocel
 * aceitar; ele acha a loja pelo id do cliente, troca a chave e, se o administrador nunca entrou, dá senha nova.
 * A senha temporária volta uma vez na resposta e não fica em log nem na auditoria.
 * O valor da mensalidade é escolhido no próprio cadastro (dono, 2026-12-19): toda loja usa o plano base do Tecnocel e
 * o valor dela fica em monthlyPriceCents, que se troca depois em "Mensalidade desta loja".
 */
const restaurantsProcedure = platformAdminProcedureFor("restaurantes");

const ownerProcedure = restaurantsProcedure.use(({ ctx, next }) => {
  if (ctx.platformAdmin.role !== "owner") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Só uma conta owner pode reenviar o cadastro ou liberar e-mail." });
  }
  return next();
});

function assertCanShareEmail(role: string) {
  if (role !== "owner") throw new TRPCError({ code: "FORBIDDEN", message: "Só uma conta owner pode liberar um e-mail já usado em outra loja." });
}

function failIfNotOk(result: TecnocelProvisionResult): asserts result is Extract<TecnocelProvisionResult, { ok: true }> {
  if (result.ok) return;
  const code = result.kind === "conflict" ? "CONFLICT" : result.kind === "invalid" ? "BAD_REQUEST" : "PRECONDITION_FAILED";
  throw new TRPCError({ code, message: result.message });
}

export const masterPanelTecnocelStoresRouter = router({
  delete: deleteTecnocelStoreProcedure,

  create: restaurantsProcedure
    .input(
      z.object({
        storeName: z.string().trim().min(2).max(120),
        monthlyPriceCents: z.number().int().min(0).max(10_000_000),
        adminName: z.string().trim().min(2).max(120),
        adminEmail: z.string().trim().toLowerCase().email().max(254),
        contactPhone: z.string().trim().max(24).optional(),
        allowSharedEmail: z.boolean().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      assertSystemAccess(ctx.platformAdmin, "tecnocel");
      if (input.allowSharedEmail) assertCanShareEmail(ctx.platformAdmin.role);
      if (!tecnocelBaseUrl()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O cadastro no Tecnocel não está configurado (TECNOCEL_URL e TECNOCEL_PROVISION_SECRET)." });
      const plan = await ensureTecnocelBasePlan();

      const created = await createRestaurantWithSubscription({
        name: input.storeName,
        planKey: plan.key,
        systemKey: "tecnocel",
        monthlyPriceCents: input.monthlyPriceCents,
        deploymentUrl: tecnocelBaseUrl(),
        contactName: input.adminName,
        contactEmail: input.adminEmail,
        contactPhone: input.contactPhone,
        actor: `platform_admin:${ctx.platformAdmin.email}`,
        // D-86: o teste de 7 dias da loja conta a partir do cadastro ("Reenviar" não mexe na assinatura).
        trialStartsNow: true,
      });
      const result = await provisionTecnocelStore({
        clientId: created.restaurantId,
        storeName: input.storeName,
        adminName: input.adminName,
        adminEmail: input.adminEmail,
        apiKey: created.apiKey,
        operator: `master.${ctx.platformAdmin.id}`,
        ...(input.allowSharedEmail ? { allowSharedEmail: true } : {}),
      });
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "tecnocel.store_created",
        entityType: "restaurant",
        entityId: created.restaurantId,
        after: { name: input.storeName, planKey: plan.key, monthlyPriceCents: input.monthlyPriceCents, provisioned: result.ok, sharedEmail: Boolean(input.allowSharedEmail), ...(result.ok ? { storeId: result.storeId } : { failure: result.kind }) },
        ip: ctx.req.ip,
      });
      if (!result.ok) return { restaurantId: created.restaurantId, provisioned: false as const, message: result.message, temporaryPassword: null };
      return { restaurantId: created.restaurantId, provisioned: true as const, message: null, temporaryPassword: result.temporaryPassword };
    }),

  resend: ownerProcedure.input(z.object({ restaurantId: z.number().int().positive(), allowSharedEmail: z.boolean().optional() })).mutation(async ({ input, ctx }) => {
    const restaurant = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
    if (restaurant.systemKey !== "tecnocel") throw new TRPCError({ code: "BAD_REQUEST", message: "Reenviar cadastro vale só para lojas do Tecnocel." });
    if (!restaurant.contactName || !restaurant.contactEmail) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Preencha o nome e o e-mail do administrador da loja antes de reenviar." });
    }
    const { apiKey } = generateApiKey();
    const result = await provisionTecnocelStore({
      clientId: restaurant.id,
      storeName: restaurant.name,
      adminName: restaurant.contactName,
      adminEmail: restaurant.contactEmail.toLowerCase(),
      apiKey,
      operator: `master.${ctx.platformAdmin.id}`,
      ...(input.allowSharedEmail ? { allowSharedEmail: true } : {}),
    });
    await recordPlatformAuditLog({
      actorAdminId: ctx.platformAdmin.id,
      actorLabel: ctx.platformAdmin.email,
      action: "tecnocel.store_resent",
      entityType: "restaurant",
      entityId: restaurant.id,
      after: { sharedEmail: Boolean(input.allowSharedEmail), ...(result.ok ? { provisioned: true, created: result.created, newPassword: result.temporaryPassword !== null } : { provisioned: false, failure: result.kind }) },
      ip: ctx.req.ip,
    });
    failIfNotOk(result);
    await setRestaurantApiKey(restaurant.id, apiKey);
    return { created: result.created, temporaryPassword: result.temporaryPassword };
  }),

  /** Dono com mais de uma loja (2026-12-22): sem esta liberação o Tecnocel recusa o e-mail já usado em outra loja. */
  releaseEmail: ownerProcedure
    .input(z.object({ restaurantId: z.number().int().positive(), email: z.string().trim().toLowerCase().email().max(254) }))
    .mutation(async ({ input, ctx }) => {
      const restaurant = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
      if (restaurant.systemKey !== "tecnocel") throw new TRPCError({ code: "BAD_REQUEST", message: "A liberação de e-mail vale só para lojas do Tecnocel." });
      const result = await releaseTecnocelEmail({ clientId: restaurant.id, email: input.email, operator: `master.${ctx.platformAdmin.id}` });
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "tecnocel.email_released",
        entityType: "restaurant",
        entityId: restaurant.id,
        after: { email: input.email, released: result.ok },
        ip: ctx.req.ip,
      });
      if (!result.ok) throw new TRPCError({ code: "PRECONDITION_FAILED", message: result.message });
      return { email: input.email };
    }),
});
