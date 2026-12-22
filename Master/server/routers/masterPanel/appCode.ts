import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { recordPlatformAuditLog } from "../../db/auditLog";
import { getPlatformAdminSecurityRecord } from "../../db/platformAdminSecurity";
import { countUnusedRecoveryCodes, disablePlatformAdminTotp, enablePlatformAdminTotp, replacePlatformAdminRecoveryCodes } from "../../db/platformAdminTotp";
import { getClientIp } from "../../_core/clientIp";
import type { TrpcContext } from "../../_core/context";
import { ENV } from "../../_core/env";
import { issueSession } from "../../_core/issueSession";
import { releaseSecondFactorAttempts, reserveSecondFactorAttempt } from "../../_core/loginRateLimit";
import { verifyPlatformPassword } from "../../_core/platformPassword";
import { isSessionRevoked, signTotpSetupToken, verifyTotpSetupToken } from "../../_core/platformSession";
import { verifySecondFactorCode } from "../../_core/secondFactor";
import { buildTotpQrCodeDataUrl, findMatchingTotpStep, generateTotpSecret } from "../../_core/totp";
import { decryptTotpSecret, encryptTotpSecret, generateRecoveryCodes, hashRecoveryCode } from "../../_core/totpCrypto";
import { platformSecurityProcedure, router } from "../../_core/trpc";

// Tela "Segurança", parte do aplicativo de códigos (Google Authenticator e parecidos). Toda
// ação pede a SENHA ATUAL e, com o aplicativo já ligado, também um código que vale hoje. Passa
// pelo mesmo limite rígido do login (5 tentativas a cada 10 min por conta): cookie de sessão
// roubado sozinho não cadastra o celular do atacante nem desliga a proteção.

const passwordSchema = z.string().min(1).max(1024);
const codeSchema = z.string().trim().min(1).max(32);
const BAD_CONFIRMATION_MESSAGE = "Senha ou código incorretos.";
const SETUP_EXPIRED_MESSAGE = "O cadastro do aplicativo expirou. Comece de novo.";

type SecurityRecord = NonNullable<Awaited<ReturnType<typeof getPlatformAdminSecurityRecord>>>;

/** Gasta uma tentativa ANTES de conferir qualquer coisa e devolve o registro da própria conta. */
async function beginAttempt(ctx: TrpcContext, adminId: number) {
  const ip = getClientIp(ctx.req);
  reserveSecondFactorAttempt(adminId, ip);
  const record = await getPlatformAdminSecurityRecord(adminId);
  if (!record?.active) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sessão de administrador inválida ou expirada." });
  return { ip, record };
}

/** Mensagem única: não diz se errou a senha ou o código. Devolve qual código valeu. */
async function assertPasswordAndCode(record: SecurityRecord, password: string, code: string) {
  const kind = (await verifyPlatformPassword(password, record.passwordHash)) ? await verifySecondFactorCode(record, code) : null;
  if (!kind) throw new TRPCError({ code: "UNAUTHORIZED", message: BAD_CONFIRMATION_MESSAGE });
  return kind;
}

function newRecoveryCodes() {
  const codes = generateRecoveryCodes();
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

function audit(record: SecurityRecord, action: string, ip: string, after?: Record<string, unknown>) {
  return recordPlatformAuditLog({ actorAdminId: record.id, actorLabel: record.email, action, entityType: "platform_admin", entityId: record.id, after, ip });
}

export const masterPanelAppCodeRouter = router({
  status: platformSecurityProcedure.query(async ({ ctx }) => ({
    enabled: ctx.platformAdmin.totpEnabled,
    required: ENV.requirePlatform2fa,
    recoveryCodesRemaining: ctx.platformAdmin.totpEnabled ? await countUnusedRecoveryCodes(ctx.platformAdmin.id) : 0,
  })),

  // Passo 1: gera o segredo e devolve o QR e a chave para digitar. NADA vai para o banco ainda:
  // o segredo volta cifrado num token de 10 min, então trocar de celular pela metade não estraga
  // o aplicativo que já funciona.
  startSetup: platformSecurityProcedure.input(z.object({ password: passwordSchema, code: codeSchema.optional() })).mutation(async ({ input, ctx }) => {
    const { ip, record } = await beginAttempt(ctx, ctx.platformAdmin.id);
    if (record.totpEnabled) {
      await assertPasswordAndCode(record, input.password, input.code ?? "");
    } else if (!(await verifyPlatformPassword(input.password, record.passwordHash))) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: "Senha atual incorreta." });
    }
    const secret = generateTotpSecret();
    const setupToken = await signTotpSetupToken(record.id, encryptTotpSecret(secret));
    releaseSecondFactorAttempts(record.id, ip);
    await audit(record, "admin.totp_setup_started", ip, { trocaDeCelular: record.totpEnabled });
    return { setupToken, qrCodeDataUrl: await buildTotpQrCodeDataUrl(record.email, secret), manualKey: secret };
  }),

  // Passo 2: confere o primeiro código, liga e entrega os 10 códigos de recuperação (única vez em que aparecem).
  confirmSetup: platformSecurityProcedure.input(z.object({ setupToken: z.string().min(1).max(4096), code: codeSchema })).mutation(async ({ input, ctx }) => {
    const { ip, record } = await beginAttempt(ctx, ctx.platformAdmin.id);
    const setup = await verifyTotpSetupToken(input.setupToken);
    if (!setup || setup.adminId !== record.id || isSessionRevoked(setup.iat, record.sessionsValidAfter)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: SETUP_EXPIRED_MESSAGE });
    }
    const step = findMatchingTotpStep(input.code, decryptTotpSecret(setup.encryptedSecret), record.email);
    if (step === null) throw new TRPCError({ code: "BAD_REQUEST", message: "Código incorreto. Confira o aplicativo e a hora do celular e tente de novo." });

    const { codes, hashes } = newRecoveryCodes();
    await enablePlatformAdminTotp(record.id, setup.encryptedSecret, step, hashes);
    releaseSecondFactorAttempts(record.id, ip);
    // Ligar derruba as sessões antigas; quem acabou de cadastrar ganha uma nova.
    await issueSession(ctx, record.id, record.email);
    await audit(record, record.totpEnabled ? "admin.totp_changed" : "admin.totp_enabled", ip);
    return { recoveryCodes: codes };
  }),

  regenerateRecoveryCodes: platformSecurityProcedure.input(z.object({ password: passwordSchema, code: codeSchema })).mutation(async ({ input, ctx }) => {
    const { ip, record } = await beginAttempt(ctx, ctx.platformAdmin.id);
    if (!record.totpEnabled) throw new TRPCError({ code: "BAD_REQUEST", message: "Cadastre o aplicativo primeiro." });
    const kind = await assertPasswordAndCode(record, input.password, input.code);
    const { codes, hashes } = newRecoveryCodes();
    await replacePlatformAdminRecoveryCodes(record.id, hashes);
    releaseSecondFactorAttempts(record.id, ip);
    await audit(record, "admin.recovery_codes_regenerated", ip, { confirmadoCom: kind });
    return { recoveryCodes: codes };
  }),

  disable: platformSecurityProcedure.input(z.object({ password: passwordSchema, code: codeSchema })).mutation(async ({ input, ctx }) => {
    if (ENV.requirePlatform2fa) {
      throw new TRPCError({ code: "FORBIDDEN", message: "O código do aplicativo é obrigatório neste painel e não pode ser desativado." });
    }
    const { ip, record } = await beginAttempt(ctx, ctx.platformAdmin.id);
    if (!record.totpEnabled) throw new TRPCError({ code: "BAD_REQUEST", message: "O código do aplicativo não está ativo." });
    const kind = await assertPasswordAndCode(record, input.password, input.code);
    await disablePlatformAdminTotp(record.id);
    releaseSecondFactorAttempts(record.id, ip);
    await issueSession(ctx, record.id, record.email);
    await audit(record, "admin.totp_disabled", ip, { confirmadoCom: kind });
    return { success: true } as const;
  }),
});
