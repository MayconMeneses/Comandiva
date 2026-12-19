import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getRestaurantById } from "../../db/restaurants";
import {
  createSupportSession,
  endPendingSupportLinks,
  findBlockingSupportSession,
  getSupportSessionByIdAnyRestaurant,
  listActiveSupportSessions,
  markSupportSessionEnded,
  setSupportSessionMode,
} from "../../db/supportSessions";
import { getPlatformAdminById } from "../../db/platformAdmins";
import { recordPlatformAuditLog } from "../../db/auditLog";
import { buildSupportEntryMessage, buildSupportModeChangedMessage, sendTelegramMessageAsync } from "../../_core/telegramService";
import { platformAdminProcedureFor, router } from "../../_core/trpc";
import { allowedSystems, assertRestaurantAccess, assertSystemAction } from "../../_core/systemAccess";
import { SUPPORT_MODES } from "../../../drizzle/schema";

// Motivo obrigatório (10 a 200 caracteres) ao abrir ou liberar alteração: espaços repetidos e quebras de linha
// viram um espaço só antes de contar, para o mínimo não ser cumprido com espaços.
export const supportReasonSchema = z
  .string()
  .transform(value => value.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(10, "Informe o motivo do acesso (mínimo 10 caracteres).").max(200, "O motivo pode ter no máximo 200 caracteres."));

function clockLabel(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
}

/** Recusa a abertura de uma segunda sessão no mesmo restaurante, deixa a tentativa na auditoria e explica quem ocupa. */
async function refuseSecondSession(
  blocking: { id: number; platformAdminId: number; expiresAt: number },
  restaurantId: number,
  reason: string,
  ctx: { platformAdmin: { id: number; email: string }; req: { ip?: string } },
): Promise<never> {
  const holder = await getPlatformAdminById(blocking.platformAdminId);
  await recordPlatformAuditLog({
    actorAdminId: ctx.platformAdmin.id,
    actorLabel: ctx.platformAdmin.email,
    action: "support.link_blocked",
    entityType: "restaurant",
    entityId: restaurantId,
    after: { blockedBySupportSessionId: blocking.id, reason },
    ip: ctx.req.ip,
  });
  throw new TRPCError({
    code: "CONFLICT",
    message: `Já existe uma sessão de Modo Suporte neste restaurante (aberta por ${holder?.email ?? "outro operador"}, válida até ${clockLabel(blocking.expiresAt)}). Encerre-a em "Suporte em andamento" antes de abrir outra.`,
  });
}

export const masterPanelSupportRouter = router({
  start: platformAdminProcedureFor("modo_suporte").input(z.object({ restaurantId: z.number().int().positive(), reason: supportReasonSchema, mode: z.enum(SUPPORT_MODES).default("leitura") })).mutation(async ({ input, ctx }) => {
    const restaurant = await assertRestaurantAccess(ctx.platformAdmin, input.restaurantId);
    assertSystemAction(restaurant.systemKey, "supportMode");
    if (restaurant.status !== "active") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Este restaurante está suspenso/cancelado — não é possível entrar em modo suporte." });
    }
    if (!restaurant.deploymentUrl) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Configure a URL de deployment deste restaurante antes de usar o Modo Suporte." });
    }

    // Uma sessão por restaurante: a nova é BLOQUEADA enquanto houver outra em andamento (derrubar a
    // anterior em silêncio cortaria o trabalho de outro operador no meio de uma alteração). Quem
    // precisa assumir usa "Encerrar agora" em "Suporte em andamento", que fica na auditoria.
    // Link do mesmo operador que nunca foi resgatado (clique duplo, popup bloqueado) é só substituído.
    await endPendingSupportLinks(restaurant.id, ctx.platformAdmin.id);
    const blocking = await findBlockingSupportSession(restaurant.id);
    if (blocking) return await refuseSecondSession(blocking, restaurant.id, input.reason, ctx);

    const { id: supportSessionId, token, expiresAt } = await createSupportSession({
      restaurantId: restaurant.id,
      platformAdminId: ctx.platformAdmin.id,
      issuedFromIp: ctx.req.ip,
      mode: input.mode,
      reason: input.reason,
    });
    // Aberturas simultâneas: depois do insert, quem tem um concorrente MAIS ANTIGO ainda valendo desiste.
    // Pelo menos um dos dois enxerga o outro, então nunca ficam duas sessões ativas no mesmo restaurante.
    const older = await findBlockingSupportSession(restaurant.id, { beforeId: supportSessionId });
    if (older) {
      await markSupportSessionEnded(supportSessionId);
      return await refuseSecondSession(older, restaurant.id, input.reason, ctx);
    }
    // Quem emitiu o link fica registrado ANTES de qualquer entrada (a entrada em si é auditada no resgate).
    await recordPlatformAuditLog({
      actorAdminId: ctx.platformAdmin.id,
      actorLabel: ctx.platformAdmin.email,
      action: "support.link_issued",
      entityType: "restaurant",
      entityId: restaurant.id,
      after: { supportSessionId, mode: input.mode, reason: input.reason },
      ip: ctx.req.ip,
    });
    // Alerta em tempo real: quem abriu o Modo Suporte em qual restaurante, de que IP, a que horas.
    // Montar o aviso nunca pode impedir o Modo Suporte de abrir (try/catch), mesma regra de sendTelegramMessageAsync.
    try {
      sendTelegramMessageAsync(
        buildSupportEntryMessage({ adminEmail: ctx.platformAdmin.email, restaurantName: restaurant.name, restaurantId: restaurant.id, ip: ctx.req.ip ?? "desconhecido", reason: input.reason, mode: input.mode }),
      );
    } catch (error) {
      console.error("[support] Falha ao montar o alerta de entrada em Modo Suporte:", error);
    }
    const base = restaurant.deploymentUrl.replace(/\/+$/, "");
    // Token no FRAGMENTO (#token=...): o navegador nunca o envia a servidor, proxy, log nem Referer.
    // Tecnocel: todas as lojas usam o mesmo endereço, então o número do cliente vai junto para a instância saber com a
    // chave de qual loja resgatar (T-21 do Tecnocel). Não é segredo: o redeem filtra o token pela loja da chave.
    const cliente = restaurant.systemKey === "tecnocel" ? `&cliente=${restaurant.id}` : "";
    return { entryUrl: `${base}/suporte/entrar#token=${encodeURIComponent(token)}${cliente}`, expiresAt, mode: input.mode };
  }),

  /**
   * Libera (ou retira) a alteração numa sessão já aberta. Liberar exige um novo motivo e deixa um novo
   * registro na auditoria e no Telegram; o deployment fica sabendo em até ~15 s pelo checkSession, e o
   * logWrite confere o modo na hora de cada alteração.
   */
  setMode: platformAdminProcedureFor("modo_suporte")
    .input(z.object({ supportSessionId: z.number().int().positive(), mode: z.enum(SUPPORT_MODES), reason: supportReasonSchema.optional() }))
    .mutation(async ({ input, ctx }) => {
      const session = await getSupportSessionByIdAnyRestaurant(input.supportSessionId);
      if (!session || session.endedAt || Date.now() > session.expiresAt) throw new TRPCError({ code: "NOT_FOUND", message: "Sessão de suporte não está mais ativa." });
      await assertRestaurantAccess(ctx.platformAdmin, session.restaurantId);
      if (session.mode === input.mode) return { mode: session.mode };
      if (input.mode === "alteracao" && !input.reason) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o motivo para liberar alterações (mínimo 10 caracteres)." });
      await setSupportSessionMode(session.id, input.mode);
      await recordPlatformAuditLog({
        actorAdminId: ctx.platformAdmin.id,
        actorLabel: ctx.platformAdmin.email,
        action: "support.mode_changed",
        entityType: "restaurant",
        entityId: session.restaurantId,
        before: { mode: session.mode },
        after: { supportSessionId: session.id, mode: input.mode, reason: input.reason ?? null },
        ip: ctx.req.ip,
      });
      if (input.mode === "alteracao" && input.reason) {
        const restaurant = await getRestaurantById(session.restaurantId);
        try {
          sendTelegramMessageAsync(buildSupportModeChangedMessage({ adminEmail: ctx.platformAdmin.email, restaurantName: restaurant?.name ?? `#${session.restaurantId}`, restaurantId: session.restaurantId, reason: input.reason }));
        } catch (error) {
          console.error("[support] Falha ao montar o alerta de liberação de alteração:", error);
        }
      }
      return { mode: input.mode };
    }),

  /** Sessões de suporte em andamento (para encerrar uma à força). */
  listActive: platformAdminProcedureFor("modo_suporte").query(async ({ ctx }) => {
    const sessions = await listActiveSupportSessions();
    const systems: string[] = allowedSystems(ctx.platformAdmin);
    const rows = await Promise.all(
      sessions.map(async session => {
        const [restaurant, admin] = await Promise.all([getRestaurantById(session.restaurantId), getPlatformAdminById(session.platformAdminId)]);
        // Só as sessões de clientes dos sistemas que a conta enxerga.
        if (!restaurant || !systems.includes(restaurant.systemKey)) return null;
        return {
          id: session.id,
          restaurantId: session.restaurantId,
          restaurantName: restaurant?.name ?? `#${session.restaurantId}`,
          adminEmail: admin?.email ?? "desconhecido",
          usedAt: session.usedAt,
          expiresAt: session.expiresAt,
          mode: session.mode,
          reason: session.reason,
        };
      }),
    );
    return rows.filter((row): row is NonNullable<typeof row> => row !== null);
  }),

  /** Encerra a sessão agora: o restaurante deixa de aceitá-la em até ~15 s (cache do deployment). */
  end: platformAdminProcedureFor("modo_suporte").input(z.object({ supportSessionId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
    const session = await getSupportSessionByIdAnyRestaurant(input.supportSessionId);
    if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Sessão de suporte não encontrada." });
    await assertRestaurantAccess(ctx.platformAdmin, session.restaurantId);
    if (!session.endedAt) await markSupportSessionEnded(session.id);
    await recordPlatformAuditLog({
      actorAdminId: ctx.platformAdmin.id,
      actorLabel: ctx.platformAdmin.email,
      action: "support.ended_by_master",
      entityType: "restaurant",
      entityId: session.restaurantId,
      after: { supportSessionId: session.id },
      ip: ctx.req.ip,
    });
    return { success: true } as const;
  }),
});
