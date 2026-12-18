import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getPlatformAdminById } from "../db/platformAdmins";
import { recordPlatformAuditLog } from "../db/auditLog";
import { getOwnSupportSession, getSupportSessionById, markSupportSessionEnded, markSupportSessionUsed } from "../db/supportSessions";
import { hashSupportToken, SUPPORT_REDEEM_WINDOW_MS } from "../_core/supportToken";
import { supportProcedurePathSchema, supportWriteSummarySchema } from "../_core/supportWriteSummary";
import { restaurantProcedure, router } from "../_core/trpc";

export { SUPPORT_REDEEM_WINDOW_MS };

function actorLabelFor(admin: Awaited<ReturnType<typeof getPlatformAdminById>>, platformAdminId: number) {
  return admin ? `platform_admin:${admin.email}` : `platform_admin:#${platformAdminId}`;
}

/**
 * Chamado pelo DEPLOYMENT do restaurante (via a própria API key, igual
 * sync.mySnapshot) — nunca diretamente pelo navegador do Super Admin.
 */
export const supportRouter = router({
  redeem: restaurantProcedure.input(z.object({ token: z.string().min(20) })).mutation(async ({ input, ctx }) => {
    const tokenHash = hashSupportToken(input.token);
    // CRÍTICO: filtra sempre por ctx.restaurant.id (resolvido da própria API
    // key de quem chama) — nunca por um restaurantId enviado no input. "Token
    // existe mas é de outro restaurante" e "token não existe" devolvem o
    // MESMO erro, pra não vazar essa distinção pra quem está adivinhando.
    const session = await getOwnSupportSession(ctx.restaurant.id, tokenHash);
    if (!session) throw new TRPCError({ code: "NOT_FOUND", message: "Link de suporte inválido." });
    if (session.usedAt) throw new TRPCError({ code: "CONFLICT", message: "Link de suporte já foi utilizado." });
    // Falha fechada: se algum dos dois prazos não for um número, vale como expirado.
    if (!(Date.now() <= Math.min(session.expiresAt, session.issuedAt + SUPPORT_REDEEM_WINDOW_MS))) throw new TRPCError({ code: "FORBIDDEN", message: "Link de suporte expirado." });

    // Admin pausado/removido no meio do caminho não consegue mais entrar com um link já emitido.
    const issuer = await getPlatformAdminById(session.platformAdminId);
    if (!issuer?.active) throw new TRPCError({ code: "FORBIDDEN", message: "Link de suporte expirado." });

    const marked = await markSupportSessionUsed(session.id);
    if (!marked) throw new TRPCError({ code: "CONFLICT", message: "Link de suporte já foi utilizado." });

    const admin = await getPlatformAdminById(session.platformAdminId);
    await recordPlatformAuditLog({
      actorAdminId: session.platformAdminId,
      actorLabel: actorLabelFor(admin, session.platformAdminId),
      action: "support.entered",
      entityType: "restaurant",
      entityId: ctx.restaurant.id,
      after: { supportSessionId: session.id, mode: session.mode },
      ip: session.issuedFromIp ?? undefined,
    });

    return {
      supportSessionId: session.id,
      restaurantName: ctx.restaurant.name,
      platformAdminEmail: admin?.email ?? "desconhecido",
      expiresAt: session.expiresAt,
      mode: session.mode,
    };
  }),

  /**
   * O deployment do restaurante pergunta (a cada ~15s, com cache) se a sessão de
   * suporte continua valendo. Falso quando: nunca resgatada, encerrada (no master
   * ou pelo "Sair"), expirada, ou o admin que a abriu foi pausado. É isto que
   * faz "Encerrar" no Painel Master derrubar o acesso na hora, em vez de esperar
   * o JWT expirar (auditoria 2026-10-10). Filtra sempre pelo restaurante da API key.
   */
  checkSession: restaurantProcedure.input(z.object({ supportSessionId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
    const session = await getSupportSessionById(ctx.restaurant.id, input.supportSessionId);
    if (!session || !session.usedAt || session.endedAt || Date.now() > session.expiresAt) return { active: false } as const;
    const admin = await getPlatformAdminById(session.platformAdminId);
    // O modo vai junto: é por aqui que o deployment fica sabendo de uma liberação/retirada de
    // alteração feita depois da abertura (a decisão final continua sendo conferida no logWrite).
    return { active: Boolean(admin?.active), mode: session.mode };
  }),

  /**
   * Registro PRÉVIO de uma alteração em Modo Suporte. O deployment do restaurante chama isto
   * ANTES de executar a mutation (ver server/_core/trpc.ts::auditSupportWrite no app) e só
   * executa se a resposta for `accepted: true`: nada é alterado sem registro. O Master também
   * confere o modo aqui (fonte da verdade): sessão em "leitura", encerrada ou expirada recusa.
   * O resumo só pode ter campos, ids, códigos e booleanos (ver supportWriteSummary.ts); texto
   * livre faz a validação falhar e a alteração não acontece.
   */
  logWrite: restaurantProcedure.input(z.object({ supportSessionId: z.number().int().positive(), procedurePath: supportProcedurePathSchema, summary: supportWriteSummarySchema })).mutation(async ({ input, ctx }) => {
    const session = await getSupportSessionById(ctx.restaurant.id, input.supportSessionId);
    if (!session || !session.usedAt || session.endedAt || Date.now() > session.expiresAt) return { accepted: false, reason: "sessao_inativa" } as const;
    const admin = await getPlatformAdminById(session.platformAdminId);
    if (!admin?.active) return { accepted: false, reason: "sessao_inativa" } as const;
    if (session.mode !== "alteracao") {
      await recordPlatformAuditLog({
        actorAdminId: session.platformAdminId,
        actorLabel: actorLabelFor(admin, session.platformAdminId),
        action: "support.write_denied",
        entityType: "restaurant",
        entityId: ctx.restaurant.id,
        after: { supportSessionId: session.id, mode: session.mode, procedurePath: input.procedurePath },
        ip: session.issuedFromIp ?? undefined,
      });
      return { accepted: false, reason: "modo_leitura" } as const;
    }
    await recordPlatformAuditLog({
      actorAdminId: session.platformAdminId,
      actorLabel: actorLabelFor(admin, session.platformAdminId),
      action: "support.write",
      entityType: "restaurant",
      entityId: ctx.restaurant.id,
      after: { supportSessionId: session.id, mode: session.mode, procedurePath: input.procedurePath, input: input.summary },
      ip: session.issuedFromIp ?? undefined,
    });
    return { accepted: true } as const;
  }),

  end: restaurantProcedure.input(z.object({ supportSessionId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
    const session = await getSupportSessionById(ctx.restaurant.id, input.supportSessionId);
    // Tolerante (igual auth.logout do app principal): sessão inexistente,
    // nunca resgatada ou já encerrada simplesmente não faz nada.
    if (!session || !session.usedAt || session.endedAt) return { success: true } as const;

    await markSupportSessionEnded(session.id);
    const admin = await getPlatformAdminById(session.platformAdminId);
    await recordPlatformAuditLog({
      actorAdminId: session.platformAdminId,
      actorLabel: actorLabelFor(admin, session.platformAdminId),
      action: "support.ended",
      entityType: "restaurant",
      entityId: ctx.restaurant.id,
      after: { supportSessionId: session.id },
      ip: session.issuedFromIp ?? undefined,
    });
    return { success: true } as const;
  }),
});
