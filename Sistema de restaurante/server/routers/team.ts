import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { COOKIE_NAME, SESSION_MAX_AGE_MS } from "../../shared/const";
import { authenticateRestaurantAccount, createRestaurantAccessAccount, deleteRestaurantAccessAccount, getRestaurantAccessAccountRole, getStoredStaffPermissions, isKnownLoginIp, listRestaurantAccessAccounts, recordAccountAudit, rememberLoginIp, setRestaurantAccessAccountActive, updateRestaurantAccessAccount } from "../db";
import { sendOwnerAlert } from "../_core/alerts";
import { getSessionCookieOptions } from "../_core/cookies";
import { assertWithinPlanLimit, assertWithinPlanLimitAndInsert } from "../_core/planLimits";
import { GRANTABLE_STAFF_AREAS } from "../_core/permissions";
import { checkRateLimit, clearRateLimit, rateLimitIp, refundRateLimit } from "../_core/rateLimit";
import { sdk } from "../_core/sdk";
import { adminOnlyProcedure, assertFeatureAvailable, publicProcedure, router } from "../_core/trpc";

const usernameSchema = z.string().trim().toLowerCase().min(3, "Use ao menos 3 caracteres.").max(64).regex(/^[a-z0-9._-]+$/, "Use apenas letras, números, ponto, hífen ou sublinhado.");
const passwordSchema = z.string().min(8, "A senha deve ter pelo menos 8 caracteres.").max(128);
const permissionsSchema = z.array(z.enum(GRANTABLE_STAFF_AREAS)).nullable().optional();

// As funções de conta (server/db/users.ts) lançam Error simples para regras de
// negócio previsíveis. Sem esta tradução, um id inexistente ou a tentativa de
// remover o admin principal virava "Erro interno" + alerta no Telegram.
const ACCOUNT_BUSINESS_ERRORS: Array<{ message: string; code: "NOT_FOUND" | "BAD_REQUEST" | "FORBIDDEN" }> = [
  { message: "Acesso não encontrado.", code: "NOT_FOUND" },
  { message: "O administrador principal não pode ser pausado.", code: "BAD_REQUEST" },
  { message: "O administrador principal não pode ser removido.", code: "BAD_REQUEST" },
  { message: "Só o próprio administrador principal pode alterar a senha ou o acesso dele.", code: "FORBIDDEN" },
];
async function translateAccountErrors<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    const known = error instanceof Error ? ACCOUNT_BUSINESS_ERRORS.find(item => item.message === error.message) : undefined;
    if (known) throw new TRPCError({ code: known.code, message: known.message });
    throw error;
  }
}

export const teamRouter = router({
  login: publicProcedure.input(z.object({ username: usernameSchema, password: passwordSchema })).mutation(async ({ input, ctx }) => {
    const ip = rateLimitIp(ctx.req.ip);
    const rateLimitKey = `login:${ip}:${input.username.toLowerCase()}`;
    const limit = checkRateLimit(rateLimitKey);
    if (!limit.allowed) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Muitas tentativas. Tente novamente em ${Math.ceil((limit.retryAfterSeconds ?? 60) / 60)} minuto(s).` });
    }
    // Limite por IP SOZINHO (além do por IP+usuário acima): sem ele, dava pra testar
    // uma senha em centenas de usuários diferentes sem nunca estourar o limite de ninguém.
    const ipLimit = checkRateLimit(`login-ip:${ip}`, { maxAttempts: 30 });
    if (!ipLimit.allowed) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Muitas tentativas. Tente novamente em ${Math.ceil((ipLimit.retryAfterSeconds ?? 60) / 60)} minuto(s).` });
    }
    // Limite por usuário, de qualquer IP: trocar de endereço não dá chutes sem fim.
    // Fica depois dos limites por IP, para um IP já barrado não gastar o da conta.
    const userKey = `login-user:${input.username.toLowerCase()}`;
    const userLimit = checkRateLimit(userKey, { maxAttempts: 50, windowMs: 60 * 60 * 1000 });
    // Estourado o limite da conta, só continua tentando quem já entrou nela deste
    // endereço (ainda sob os limites por IP acima): assim terceiros não trancam o
    // dono fora errando a senha de propósito. O dono é avisado.
    if (!userLimit.allowed) {
      void sendOwnerAlert("Muitas tentativas de login numa conta", `O usuário "${input.username}" passou do limite de tentativas por hora. Endereços novos ficam bloqueados; os que já entraram nessa conta continuam. Se não foi a equipe, troque a senha.`, "loginAttempts", "WARNING", "Autenticação");
    }
    if (!userLimit.allowed && !(ip !== "sem-ip" && (await isKnownLoginIp(input.username, ip)))) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Muitas tentativas. Tente novamente em ${Math.ceil((userLimit.retryAfterSeconds ?? 60) / 60)} minuto(s).` });
    }
    const account = await authenticateRestaurantAccount(input.username, input.password);
    if (!account) throw new TRPCError({ code: "UNAUTHORIZED", message: "Usuário ou senha inválidos." });
    clearRateLimit(rateLimitKey);
    // Só devolve o que foi de fato contado: acima do limite nada foi somado.
    if (userLimit.allowed) refundRateLimit(userKey);
    if (ip !== "sem-ip") {
      // Falhar em lembrar o endereço não pode impedir um login certo.
      await rememberLoginIp({ userId: account.user.id, actorName: account.user.name ?? input.username, username: input.username, ip }).catch(() => console.warn("[login] Não foi possível registrar o endereço do login."));
    }
    const token = await sdk.createSessionToken(account.user.openId, { name: account.user.name ?? account.credential.username });
    ctx.res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(ctx.req), maxAge: SESSION_MAX_AGE_MS });
    return { name: account.user.name, role: account.user.role };
  }),
  // list também fica de fora do Modo Suporte (adminOnlyProcedure, não
  // adminProcedure) — a lista já devolve usuário, papel, permissões e último
  // login de cada conta admin/staff do restaurante, o mesmo tipo de dado
  // sensível que create/update/setActive/delete abaixo protegem.
  // create/update/setActive/delete ficam de fora do Modo Suporte mesmo com
  // escrita liberada no resto — gerenciar credenciais de outras contas
  // admin/staff é justamente o tipo de coisa que o usuário pediu pra manter
  // bloqueada (ver [[project_saas_whitelabel_transformation]]).
  list: adminOnlyProcedure.query(() => listRestaurantAccessAccounts()),
  create: adminOnlyProcedure.input(z.object({ name: z.string().trim().min(2).max(120), username: usernameSchema, password: passwordSchema, role: z.enum(["staff", "admin"]).default("staff"), permissions: permissionsSchema })).mutation(async ({ input, ctx }) => {
    // Escolher áreas específicas (em vez de deixar a conta staff só com o
    // básico de pedidos/mesas) é recurso de plano (Premium) desde a
    // reestruturação de planos, 2026-09-11 — checagem condicional ao input,
    // não no procedure inteiro, porque criar staff sem nenhuma área extra
    // continua liberado em qualquer plano.
    if (input.permissions && input.permissions.length > 0) await assertFeatureAvailable("advanced_team");
    const created = await assertWithinPlanLimitAndInsert("users", tx => createRestaurantAccessAccount(input, tx), input.role);
    // Sem senha nenhuma no log — só o que é seguro de aparecer na tela de
    // Auditoria (achado M1: antes, criar/pausar/excluir conta não deixava
    // rastro nenhum).
    await recordAccountAudit({ actorUserId: ctx.user.id, actorName: ctx.user.name ?? ctx.user.openId, action: "team.created", entityType: "user", entityId: created.userId, after: { username: created.username, role: created.role, name: created.name }, ip: ctx.req.ip });
    return created;
  }),
  update: adminOnlyProcedure.input(z.object({ accountId: z.number().int().positive(), name: z.string().trim().min(2).max(120), password: passwordSchema.optional(), permissions: permissionsSchema })).mutation(async ({ input, ctx }) => {
    // Mesmo gate do create acima, mas só trava se a restrição estiver
    // MUDANDO de verdade (comparado ao que já está salvo) — editar nome/senha
    // de uma conta já restrita, sem tocar nas áreas, nunca deve travar, senão
    // quebraríamos contas configuradas antes desta regra existir (regra de
    // não quebrar configuração existente).
    // currentPermissions só é buscado quando realmente precisa (mesma
    // condição de antes) — não vira uma chamada extra ao banco em toda
    // edição, e o log de auditoria abaixo não depende dele: registra o que
    // foi enviado no input, não um diff contra o estado anterior.
    if (input.permissions && input.permissions.length > 0) {
      const currentPermissions = await getStoredStaffPermissions(input.accountId);
      const changed = currentPermissions.length !== input.permissions.length || !input.permissions.every(area => currentPermissions.includes(area));
      if (changed) await assertFeatureAvailable("advanced_team");
    }
    const result = await translateAccountErrors(() => updateRestaurantAccessAccount(input, ctx.user.id));
    await recordAccountAudit({
      actorUserId: ctx.user.id,
      actorName: ctx.user.name ?? ctx.user.openId,
      action: "team.updated",
      entityType: "user",
      entityId: input.accountId,
      after: { name: input.name, permissions: input.permissions, passwordChanged: Boolean(input.password) },
      ip: ctx.req.ip,
    });
    return result;
  }),
  setActive: adminOnlyProcedure.input(z.object({ accountId: z.number().int().positive(), active: z.boolean() })).mutation(async ({ input, ctx }) => {
    if (input.active) await assertWithinPlanLimit("users", await translateAccountErrors(() => getRestaurantAccessAccountRole(input.accountId))); // reativar conta pausada também conta contra o limite do plano
    const result = await translateAccountErrors(() => setRestaurantAccessAccountActive(input.accountId, input.active, ctx.user.id));
    await recordAccountAudit({ actorUserId: ctx.user.id, actorName: ctx.user.name ?? ctx.user.openId, action: input.active ? "team.reactivated" : "team.paused", entityType: "user", entityId: input.accountId, after: { active: input.active }, ip: ctx.req.ip });
    return result;
  }),
  delete: adminOnlyProcedure.input(z.object({ accountId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
    const result = await translateAccountErrors(() => deleteRestaurantAccessAccount(input.accountId, ctx.user.id));
    await recordAccountAudit({ actorUserId: ctx.user.id, actorName: ctx.user.name ?? ctx.user.openId, action: "team.deleted", entityType: "user", entityId: input.accountId, ip: ctx.req.ip });
    return result;
  }),
});
