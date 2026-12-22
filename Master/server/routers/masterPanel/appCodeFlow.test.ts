import * as OTPAuth from "otpauth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "../../_core/context";

/**
 * Código do aplicativo no Painel Master: cadastro, login, códigos de recuperação e troca de celular.
 * TOTP, cifra e hash são os REAIS; só o banco é uma versão em memória e o relógio é controlado.
 */
type FakeAdmin = {
  id: number; name: string; email: string; active: boolean; passwordHash: string;
  securityEnabled: boolean; securityFriendHash: string | null; securityPinHash: string | null;
  totpEnabled: boolean; totpSecret: string | null; totpLastStep: number | null; sessionsValidAfter: number | null;
};
const state = vi.hoisted(() => ({
  admin: null as unknown as FakeAdmin,
  recovery: [] as { hash: string; used: boolean }[],
  audit: [] as { action: string; after?: unknown }[],
  telegram: [] as string[],
}));
const env = vi.hoisted(() => ({ ENV: { platformJwtSecret: "test-only-platform-secret-32-chars-min", platformSessionCookieName: "platform_session", requirePlatform2fa: false } }));
vi.mock("../../_core/env", () => env);
vi.mock("../../_core/platformPassword", () => ({ verifyPlatformPassword: async (password: string) => password === "senha-certa" }));
vi.mock("../../db/auditLog", () => ({ recordPlatformAuditLog: async (entry: { action: string }) => { state.audit.push(entry); } }));
vi.mock("../../_core/telegramService", async original => ({ ...(await original<typeof import("../../_core/telegramService")>()), sendTelegramMessageAsync: (text: string) => { state.telegram.push(text); } }));
vi.mock("../../db/platformAdmins", () => ({
  authenticatePlatformAdmin: async (_email: string, password: string) => (password === "senha-certa" ? { ok: true, admin: { ...state.admin } } : { ok: false, knownAdmin: null }),
  markPlatformAdminSignedIn: async () => undefined,
}));
const now = () => Math.floor(Date.now() / 1000);
vi.mock("../../db/platformAdminSecurity", () => ({
  getPlatformAdminSecurityRecord: async (id: number) => (state.admin.id === id ? { ...state.admin } : undefined),
}));
vi.mock("../../db/platformAdminTotp", () => ({
  claimTotpStep: async (_id: number, step: number) => {
    if (state.admin.totpLastStep !== null && state.admin.totpLastStep >= step) return false;
    state.admin.totpLastStep = step;
    return true;
  },
  enablePlatformAdminTotp: async (_id: number, totpSecret: string, totpLastStep: number, hashes: string[]) => {
    Object.assign(state.admin, { totpEnabled: true, totpSecret, totpLastStep, sessionsValidAfter: now() });
    state.recovery = hashes.map(hash => ({ hash, used: false }));
  },
  disablePlatformAdminTotp: async () => {
    Object.assign(state.admin, { totpEnabled: false, totpSecret: null, totpLastStep: null, sessionsValidAfter: now() });
    state.recovery = [];
  },
  replacePlatformAdminRecoveryCodes: async (_id: number, hashes: string[]) => { state.recovery = hashes.map(hash => ({ hash, used: false })); },
  consumeRecoveryCode: async (_id: number, hash: string) => {
    const found = state.recovery.find(row => row.hash === hash && !row.used);
    if (found) found.used = true;
    return Boolean(found);
  },
  countUnusedRecoveryCodes: async () => state.recovery.filter(row => !row.used).length,
}));

import { hashSecurityAnswers } from "../../_core/securityAnswers";
import { signTotpSetupToken, verifyPlatformSessionToken } from "../../_core/platformSession";
import { encryptTotpSecret } from "../../_core/totpCrypto";
import { masterPanelAppCodeRouter } from "./appCode";
import { masterPanelAuthRouter } from "./auth";

let nextId = 5000;
let nextIp = 1;
function makeCtx(withAdmin = false) {
  return {
    req: { ip: `203.0.113.${nextIp++}`, headers: {}, socket: {} } as unknown as TrpcContext["req"],
    res: { cookie: vi.fn(), clearCookie: vi.fn() } as unknown as TrpcContext["res"],
    restaurant: null,
    platformAdmin: withAdmin ? ({ ...state.admin, role: "owner", permissions: [] } as never) : null,
  } as TrpcContext & { res: { cookie: ReturnType<typeof vi.fn> } };
}
const app = () => masterPanelAppCodeRouter.createCaller(makeCtx(true));
const auth = (ctx = makeCtx()) => masterPanelAuthRouter.createCaller(ctx);
const codeOf = (key: string) => new OTPAuth.TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(key) }).generate({ timestamp: Date.now() });
const wait = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
const actions = () => state.audit.map(entry => entry.action);

async function enroll() {
  const { setupToken, manualKey } = await app().startSetup({ password: "senha-certa" });
  const { recoveryCodes } = await app().confirmSetup({ setupToken, code: codeOf(manualKey) });
  wait(31);
  return { manualKey, recoveryCodes };
}
async function withQuestions() {
  const { friendHash, pinHash } = await hashSecurityAnswers("Carlos", "4821");
  Object.assign(state.admin, { securityEnabled: true, securityFriendHash: friendHash, securityPinHash: pinHash });
}
async function step1() {
  const result = await auth().login({ email: state.admin.email, password: "senha-certa" });
  if (!result.requiresSecurity) throw new Error("esperava o passo 2");
  return result;
}

beforeEach(() => {
  const id = nextId++;
  state.admin = { id, name: "Dono", email: `dono${id}@exemplo.com`, active: true, passwordHash: "x", securityEnabled: false, securityFriendHash: null, securityPinHash: null, totpEnabled: false, totpSecret: null, totpLastStep: null, sessionsValidAfter: null };
  state.recovery = []; state.audit = []; state.telegram = [];
  env.ENV.requirePlatform2fa = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
});
afterEach(() => { vi.useRealTimers(); });

describe("cadastrar o aplicativo", () => {
  it("nada vai para o banco antes do primeiro código certo; depois liga, cifra o segredo e entrega 10 códigos", async () => {
    const { setupToken, manualKey, qrCodeDataUrl } = await app().startSetup({ password: "senha-certa" });
    expect(qrCodeDataUrl).toMatch(/^data:image\/png/);
    expect(state.admin.totpSecret).toBeNull();
    await expect(app().confirmSetup({ setupToken, code: "000000" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.admin.totpEnabled).toBe(false);
    const { recoveryCodes } = await app().confirmSetup({ setupToken, code: codeOf(manualKey) });
    expect(recoveryCodes).toHaveLength(10);
    expect(state.admin.totpEnabled).toBe(true);
    const stored = JSON.stringify([state.admin, state.recovery, state.audit]);
    expect(stored).not.toContain(manualKey);
    expect(stored).not.toContain(recoveryCodes[0]);
    expect(actions()).toContain("admin.totp_enabled");
  });

  it("senha errada não começa; token de outra conta, vencido ou anterior a uma revogação é recusado", async () => {
    await expect(app().startSetup({ password: "errada" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const { setupToken, manualKey } = await app().startSetup({ password: "senha-certa" });
    const alheio = await signTotpSetupToken(state.admin.id + 1, encryptTotpSecret(manualKey));
    await expect(app().confirmSetup({ setupToken: alheio, code: codeOf(manualKey) })).rejects.toThrow(/expirou/);
    wait(5);
    state.admin.sessionsValidAfter = now();
    await expect(app().confirmSetup({ setupToken, code: codeOf(manualKey) })).rejects.toThrow(/expirou/);
    state.admin.sessionsValidAfter = null;
    wait(601);
    await expect(app().confirmSetup({ setupToken, code: codeOf(manualKey) })).rejects.toThrow(/expirou/);
    expect(state.admin.totpEnabled).toBe(false);
    expect(await verifyPlatformSessionToken(setupToken)).toBeNull();
  });
});

describe("login com o aplicativo", () => {
  it("conta com pergunta E aplicativo: precisa dos dois; faltar ou errar um deles não abre sessão", async () => {
    await withQuestions();
    const { manualKey } = await enroll();
    const { pendingToken, asks } = await step1();
    expect(asks).toEqual({ questions: true, app: true });
    const ok = { pendingToken, friendAnswer: "carlos", pin: "4821" };
    const messages = new Set<string>();
    for (const wrong of [ok, { ...ok, code: "000000" }, { ...ok, pin: "1111", code: codeOf(manualKey) }, { pendingToken, code: codeOf(manualKey) }]) {
      const ctx = makeCtx();
      messages.add((await auth(ctx).verifySecurity(wrong).catch(error => error)).message);
      expect(ctx.res.cookie).not.toHaveBeenCalled();
    }
    expect(messages.size).toBe(1);
    // As respostas erradas acima não gastaram o código certo.
    const ctx = makeCtx();
    await expect(auth(ctx).verifySecurity({ ...ok, code: codeOf(manualKey) })).resolves.toMatchObject({ requiresSecurity: false });
    expect(ctx.res.cookie).toHaveBeenCalled();
    expect(state.telegram.at(-1)).toContain("código do aplicativo");
  });

  it("conta só com aplicativo: pede só o código; o mesmo código não entra duas vezes, nem o usado no cadastro", async () => {
    const { setupToken, manualKey } = await app().startSetup({ password: "senha-certa" });
    const used = codeOf(manualKey);
    await app().confirmSetup({ setupToken, code: used });
    const first = await step1();
    expect(first.asks).toEqual({ questions: false, app: true });
    await expect(auth().verifySecurity({ pendingToken: first.pendingToken, code: used })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    wait(31);
    const code = codeOf(manualKey);
    await auth().verifySecurity({ pendingToken: (await step1()).pendingToken, code });
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, code })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("código de recuperação vale uma vez e não é gasto quando a resposta está errada", async () => {
    await withQuestions();
    const { recoveryCodes } = await enroll();
    const code = recoveryCodes[0]!.toLowerCase();
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, friendAnswer: "outro", pin: "4821", code })).rejects.toThrow();
    expect((await app().status()).recoveryCodesRemaining).toBe(10);
    await auth().verifySecurity({ pendingToken: (await step1()).pendingToken, friendAnswer: "carlos", pin: "4821", code });
    expect((await app().status()).recoveryCodesRemaining).toBe(9);
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, friendAnswer: "carlos", pin: "4821", code })).rejects.toThrow();
  });

  it("depois de 5 erros a conta trava por um tempo, mesmo com o código certo", async () => {
    const { manualKey } = await enroll();
    const { pendingToken } = await step1();
    for (let i = 0; i < 5; i += 1) await auth().verifySecurity({ pendingToken, code: "000000" }).catch(() => undefined);
    await expect(auth().verifySecurity({ pendingToken, code: codeOf(manualKey) })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });
});

describe("trocar de celular, novos códigos e desativar", () => {
  it("trocar exige um código que vale hoje; até confirmar, o celular antigo continua valendo; depois, só o novo", async () => {
    const { manualKey, recoveryCodes } = await enroll();
    await expect(app().startSetup({ password: "senha-certa" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const next = await app().startSetup({ password: "senha-certa", code: recoveryCodes[0] });
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, code: codeOf(manualKey) })).resolves.toBeTruthy();
    await app().confirmSetup({ setupToken: next.setupToken, code: codeOf(next.manualKey) });
    expect(actions()).toContain("admin.totp_changed");
    wait(31);
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, code: codeOf(manualKey) })).rejects.toThrow();
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, code: recoveryCodes[1]! })).rejects.toThrow();
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, code: codeOf(next.manualKey) })).resolves.toBeTruthy();
  });

  it("novos códigos de recuperação anulam a lista anterior", async () => {
    const { manualKey, recoveryCodes } = await enroll();
    const fresh = await app().regenerateRecoveryCodes({ password: "senha-certa", code: codeOf(manualKey) });
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, code: recoveryCodes[0]! })).rejects.toThrow();
    await expect(auth().verifySecurity({ pendingToken: (await step1()).pendingToken, code: fresh.recoveryCodes[0]! })).resolves.toBeTruthy();
  });

  it("desativar exige senha e código, e é proibido quando o painel exige o aplicativo", async () => {
    const { manualKey } = await enroll();
    await expect(app().disable({ password: "errada", code: codeOf(manualKey) })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    env.ENV.requirePlatform2fa = true;
    await expect(app().disable({ password: "senha-certa", code: codeOf(manualKey) })).rejects.toMatchObject({ code: "FORBIDDEN" });
    env.ENV.requirePlatform2fa = false;
    await app().disable({ password: "senha-certa", code: codeOf(manualKey) });
    expect(state.admin).toMatchObject({ totpEnabled: false, totpSecret: null });
  });
});

describe("exigência ligada (PLATFORM_REQUIRE_2FA)", () => {
  it("quem já tem a pergunta mas não o aplicativo entra e é mandado para o cadastro", async () => {
    env.ENV.requirePlatform2fa = true;
    await withQuestions();
    await expect(auth(makeCtx(true)).me()).resolves.toMatchObject({ mustSetupSecurity: true });
    await enroll();
    await expect(auth(makeCtx(true)).me()).resolves.toMatchObject({ mustSetupSecurity: false });
  });
});
