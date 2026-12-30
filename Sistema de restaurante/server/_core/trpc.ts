import { NOT_ADMIN_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod";
import { getStaffPermissionsByUserId } from "../db/users";
import { sendOwnerAlert } from "./alerts";
import { redactSecrets } from "./redactSecrets";
import type { TrpcContext } from "./context";
import { getLicenseSnapshot, type FeatureId } from "./license";
import { registerSupportWriteOrThrow } from "./supportWrite";
import type { StaffPermissionArea } from "./permissions";

export type FeatureLockedInfo = { featureId: FeatureId; requiredPlanKey: string | null; requiredPlanName: string | null };

// appRouter (../routers.ts) aninha cada arquivo de router num namespace
// próprio — o primeiro segmento do `path` do tRPC já diz de qual área do
// sistema veio o erro, sem precisar caçar isso no código toda vez que um
// alerta chega. Mantido perto do errorFormatter (único lugar que usa isso).
const AREA_BY_NAMESPACE: Record<string, string> = {
  admin: "Painel administrativo",
  catalog: "Cardápio público",
  order: "Pedido (checkout/acompanhamento)",
  customer: "Cadastro de cliente",
  dataRights: "Portal de dados pessoais (LGPD)",
  table: "Mesas (QR Code + painel operacional)",
  support: "Modo Suporte",
  kitchenDevice: "TV da cozinha (aparelhos)",
  system: "Sistema",
  auth: "Autenticação",
};
export function describeArea(path: string | undefined): string {
  const namespace = path?.split(".")[0];
  return (namespace && AREA_BY_NAMESPACE[namespace]) || "Comandiva (área desconhecida)";
}

/**
 * Decide se um erro de requisição merece alerta pro dono e dispara se sim —
 * extraído do errorFormatter abaixo só pra dar pra testar essa decisão
 * isoladamente (server/trpc-error-alert.test.ts), sem precisar simular uma
 * requisição HTTP real (createCaller() NÃO passa pelo errorFormatter — só o
 * adaptador HTTP de verdade faz isso).
 */
export function alertOnUnintentionalInternalError(error: { code: string; cause?: unknown }, path: string | undefined): boolean {
  // Uma exceção não tratada (erro do driver do banco, de uma API externa
  // etc.) chega aqui auto-empacotada pelo próprio tRPC como TRPCError com
  // `cause` = o erro original — nesse caso error.message é a mensagem CRUA
  // do erro interno. Um TRPCError lançado por nós de propósito (ex.:
  // "Banco de dados indisponível") nunca define `cause`, então não cai
  // aqui e mantém a mensagem curada normalmente.
  const isUnintentionalInternalError = error.code === "INTERNAL_SERVER_ERROR" && error.cause instanceof Error && !(error.cause instanceof ZodError);
  if (isUnintentionalInternalError) {
    // Nunca o objeto do erro: o do Drizzle carrega os valores da consulta (no
    // order.track, o telefone do cliente). Só o texto sem os valores e o código do banco.
    const cause = error.cause as Error & { cause?: { code?: string } };
    console.error("[trpc] Erro interno não tratado:", redactSecrets(cause.stack ?? cause.message), cause.cause?.code ?? "");
    // Mesmo canal (Telegram/e-mail/webhook) já usado pra uncaughtException —
    // aqui é o caso "menor" (um endpoint falhou, servidor continua de pé),
    // por isso kind próprio ("trpcInternalError") com seu próprio throttle
    // de 10min, em vez de competir pela janela do crash total do processo.
    void sendOwnerAlert(`Erro interno numa requisição (${path ?? "endpoint desconhecido"})`, (error.cause as Error).stack ?? (error.cause as Error).message, "trpcInternalError", undefined, describeArea(path));
  }
  return isUnintentionalInternalError;
}

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error, path }) {
    const cause = error.cause as { featureLocked?: FeatureLockedInfo } | undefined;
    // Erro de validação (Zod) chega em error.cause com a mensagem já amigável
    // em cada issue — sem isso, shape.message vira o JSON bruto de issues[],
    // que os formulários mostram direto pro usuário final (ex: campo "usuário").
    const zodMessage = error.cause instanceof ZodError ? error.cause.issues[0]?.message : undefined;
    const isUnintentionalInternalError = alertOnUnintentionalInternalError(error, path);
    return {
      ...shape,
      message: zodMessage ?? (isUnintentionalInternalError ? "Erro interno. Tente novamente." : shape.message),
      data: cause?.featureLocked ? { ...shape.data, featureLocked: cause.featureLocked } : shape.data,
    };
  },
});

export const router = t.router;
export const mergeRouters = t.mergeRouters;
export const publicProcedure = t.procedure;

/**
 * Guarda "só usuário real" — sem fallback de sessão de suporte, pros pontos
 * mais sensíveis que ficam de fora do Modo Suporte mesmo com escrita liberada
 * no resto: credenciais de gateway de pagamento e gestão de outras contas
 * admin/staff (ver server/routers/admin/paymentGateways.ts e team.ts).
 */
export const adminOnlyProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);

// Toda mutation feita sob uma sessão de suporte (nunca sob login real) é
// registrada no Master ANTES de executar e só executa se ele aceitar: respeita o
// modo "leitura" e não altera nada sem registro. Ver server/_core/supportWrite.ts
// e Master/server/routers/support.ts::logWrite.
const auditSupportWrite = t.middleware(async ({ ctx, next, path, type, getRawInput }) => {
  if (type === "mutation" && !ctx.user && ctx.supportSession) {
    await registerSupportWriteOrThrow(path, await getRawInput(), ctx.supportSession);
  }
  return next();
});

/**
 * Aceita admin real OU uma sessão de suporte válida — Modo Suporte tem acesso
 * de leitura E escrita completo por padrão; os poucos pontos que devem ficar
 * de fora mesmo em modo suporte usam adminOnlyProcedure acima em vez desta.
 * Sessão real sempre tem prioridade se as duas existirem no mesmo navegador.
 * Toda mutation feita sob sessão de suporte é reportada ao saas-core
 * (auditSupportWrite) — ver [[project_saas_whitelabel_transformation]].
 */
export const adminProcedure = t.procedure
  .use(
    t.middleware(async opts => {
      const { ctx, next } = opts;
      if (ctx.user && ctx.user.role === "admin") return next({ ctx: { ...ctx, user: ctx.user } });
      if (ctx.supportSession) return next({ ctx: { ...ctx, user: null, supportSession: ctx.supportSession } });
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }),
  )
  .use(auditSupportWrite);

export const restaurantProcedure = t.procedure
  .use(
    t.middleware(async opts => {
      const { ctx, next } = opts;
      if (ctx.user && (ctx.user.role === "admin" || ctx.user.role === "staff")) return next({ ctx: { ...ctx, user: ctx.user } });
      if (ctx.supportSession) return next({ ctx: { ...ctx, user: null, supportSession: ctx.supportSession } });
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }),
  )
  .use(auditSupportWrite);

/**
 * Igual `restaurantProcedure` (admin sempre passa, sessão de suporte sempre
 * passa — ambos já têm acesso total), mas uma conta STAFF só passa se essa
 * área específica estiver na lista de permissões extras dela (ver
 * server/_core/permissions.ts). Sem nenhuma permissão extra configurada
 * (`permissions: null`, o padrão), staff continua exatamente como hoje: sem
 * acesso a essas áreas — isso é aditivo, nunca tira acesso de ninguém.
 */
export function restaurantProcedureFor(area: StaffPermissionArea) {
  return t.procedure
    .use(
      t.middleware(async opts => {
        const { ctx, next } = opts;
        if (ctx.user?.role === "admin") return next({ ctx: { ...ctx, user: ctx.user } });
        if (ctx.supportSession) return next({ ctx: { ...ctx, user: null, supportSession: ctx.supportSession } });
        if (ctx.user?.role === "staff") {
          const areas = await getStaffPermissionsByUserId(ctx.user.id);
          if (areas.includes(area)) return next({ ctx: { ...ctx, user: ctx.user } });
        }
        throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
      }),
    )
    .use(auditSupportWrite);
}

/**
 * Middleware de gate por plano — empilhável em cima de qualquer procedure
 * (public/protected/admin/restaurant) quando o endpoint precisa também
 * checar se o plano atual do restaurante libera essa feature. O erro carrega
 * `featureLocked` (via errorFormatter acima) pro frontend distinguir "sem
 * permissão" de "bloqueado por plano" e oferecer upgrade em vez de só negar.
 */
/** Sem nenhum recurso = assinatura fora de dia, não um plano menor. Senão, nome do plano (nunca a chave interna: a do Entrada é `essencial`) e, quando há, o plano que libera o recurso. */
const lockedMessage = ({ planName, features }: { planName: string; features: readonly string[] }, requiredPlanName?: string) =>
  !features.length ? 'A assinatura do restaurante não está ativa. O administrador pode regularizar em "Meu plano".' : `Este recurso não está disponível no plano ${planName}.${requiredPlanName ? ` Ele faz parte do plano ${requiredPlanName}.` : ""}`;

/**
 * Mesma checagem de `requireFeature`, mas como função simples em vez de
 * middleware — usada quando o gate por plano é CONDICIONAL ao conteúdo do
 * input (ex.: só travar a criação de staff quando o input pede permissão
 * granular), não em todo o procedure. Lança o mesmo formato de erro
 * (`featureLocked`) pro frontend tratar igual em qualquer um dos dois casos.
 */
export async function assertFeatureAvailable(featureId: FeatureId) {
  const snapshot = await getLicenseSnapshot();
  if (!snapshot.features.includes(featureId)) {
    const required = snapshot.lockedFeatures[featureId];
    throw new TRPCError({
      code: "FORBIDDEN",
      message: lockedMessage(snapshot, required?.requiredPlanName),
      cause: {
        featureLocked: {
          featureId,
          requiredPlanKey: required?.requiredPlanKey ?? null,
          requiredPlanName: required?.requiredPlanName ?? null,
        } satisfies FeatureLockedInfo,
      },
    });
  }
}

export function requireFeature(featureId: FeatureId) {
  return t.middleware(async ({ next }) => {
    await assertFeatureAvailable(featureId);
    return next();
  });
}

/** Açúcar pro caso público (mesa/QR): equivalente a publicProcedure.use(requireFeature(...)). */
export const featureProcedure = (featureId: FeatureId) => t.procedure.use(requireFeature(featureId));

/**
 * Igual `assertFeatureAvailable`, mas passa se QUALQUER uma das features
 * estiver no plano — usado quando um endpoint é lido por telas gateadas por
 * features DIFERENTES (ex.: operationalSnapshot, consultado tanto pelo
 * painel/cozinha, gateados por "kitchen", quanto pelo mapa de mesas do admin,
 * gateado por "tables_qr" — hoje sempre vendidos juntos no mesmo plano, mas
 * são eixos de plano distintos; exigir só um deles bastando evita travar um
 * consumidor legítimo caso um dia sejam vendidos separados). Reporta a
 * PRIMEIRA feature da lista como motivo do bloqueio — é a mais representativa
 * pro endpoint que a estiver chamando.
 */
export async function assertAnyFeatureAvailable(featureIds: FeatureId[]) {
  const snapshot = await getLicenseSnapshot();
  if (featureIds.some(featureId => snapshot.features.includes(featureId))) return;
  const featureId = featureIds[0];
  const required = snapshot.lockedFeatures[featureId];
  throw new TRPCError({
    code: "FORBIDDEN",
    message: lockedMessage(snapshot, required?.requiredPlanName),
    cause: {
      featureLocked: {
        featureId,
        requiredPlanKey: required?.requiredPlanKey ?? null,
        requiredPlanName: required?.requiredPlanName ?? null,
      } satisfies FeatureLockedInfo,
    },
  });
}

export function requireAnyFeature(featureIds: FeatureId[]) {
  return t.middleware(async ({ next }) => {
    await assertAnyFeatureAvailable(featureIds);
    return next();
  });
}
