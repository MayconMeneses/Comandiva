import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getClientIp } from "../../_core/clientIp";
import { releaseSecondFactorAttempts, reserveSecondFactorAttempt } from "../../_core/loginRateLimit";
import { verifyPlatformPassword } from "../../_core/platformPassword";
import { assertRestaurantAccess } from "../../_core/systemAccess";
import { deleteTecnocelStore } from "../../_core/tecnocelDelete";
import { platformAdminProcedureFor } from "../../_core/trpc";
import { recordPlatformAuditLog } from "../../db/auditLog";
import { deleteTecnocelRestaurant } from "../../db/deleteRestaurant";
import { getPlatformAdminSecurityRecord } from "../../db/platformAdminSecurity";
import { setRestaurantStatus } from "../../db/restaurants";

/**
 * Exclusão definitiva de uma loja do Tecnocel (dono, 2026-12-22): só conta owner, com a senha da própria conta do
 * Master, sob o mesmo limite de tentativas da tela Segurança. Ordem: senha, cobrança, Tecnocel, Master. Se uma etapa
 * falhar, as seguintes não acontecem e o pedido pode ser repetido.
 */
export const deleteTecnocelStoreProcedure = platformAdminProcedureFor("restaurantes")
  .input(z.object({ restaurantId: z.number().int().positive(), password: z.string().min(1).max(1024) }))
  .mutation(async ({ input, ctx }) => {
    const admin = ctx.platformAdmin;
    if (admin.role !== "owner") throw new TRPCError({ code: "FORBIDDEN", message: "Só uma conta owner pode excluir uma loja." });
    const restaurant = await assertRestaurantAccess(admin, input.restaurantId);
    if (restaurant.systemKey !== "tecnocel") throw new TRPCError({ code: "BAD_REQUEST", message: "A exclusão vale só para lojas do Tecnocel." });

    const ip = getClientIp(ctx.req);
    const audit = (action: string, after: unknown) =>
      recordPlatformAuditLog({ actorAdminId: admin.id, actorLabel: admin.email, action, entityType: "restaurant", entityId: restaurant.id, before: { name: restaurant.name }, after, ip });

    reserveSecondFactorAttempt(admin.id, ip);
    const record = await getPlatformAdminSecurityRecord(admin.id);
    if (!record?.active || !(await verifyPlatformPassword(input.password, record.passwordHash))) {
      await audit("tecnocel.store_delete_denied", { reason: "bad_password" });
      throw new TRPCError({ code: "BAD_REQUEST", message: "Senha incorreta. Nada foi excluído." });
    }
    releaseSecondFactorAttempts(admin.id, ip);

    // Cancela antes a cobrança no Mercado Pago (se houver); se ele recusar, para aqui e nada muda.
    await setRestaurantStatus(restaurant.id, "cancelled");

    const result = await deleteTecnocelStore({ clientId: restaurant.id, operator: `master.${admin.id}` });
    if (!result.ok) {
      await audit("tecnocel.store_delete_failed", { failure: result.kind });
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: `${result.message} A loja ficou cancelada (sem cobrança), mas não foi excluída. Tente excluir de novo.` });
    }
    const summary = await deleteTecnocelRestaurant(restaurant.id);
    await audit("tecnocel.store_deleted", { storeId: result.storeId, filesRemoved: result.filesRemoved, ...summary });
    return { name: restaurant.name, filesRemoved: result.filesRemoved };
  });
