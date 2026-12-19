import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { GRANTABLE_MASTER_AREAS } from "./_core/permissions";
import { parseSystemAccess, serializeSystemAccess } from "../shared/systems";

/**
 * Master único com vários sistemas (plano MASTER_LOJAS do Tecnocel, D-79 e D-83): o acesso vale pelo sistema
 * gravado no cliente, no plano ou no recurso, nunca pelo seletor da tela.
 */
const mocks = vi.hoisted(() => ({
  getRestaurantById: vi.fn(),
  getRestaurantDetailForPanel: vi.fn(),
  listRestaurantsForPanel: vi.fn(),
  updateRestaurantContact: vi.fn(),
  createPlatformAdmin: vi.fn(),
  getPlatformAdminById: vi.fn(),
  updatePlatformAdmin: vi.fn(),
  getPlanById: vi.fn(),
  getFeatureById: vi.fn(),
  setPlanFeature: vi.fn(),
  savePlan: vi.fn(),
  listPlansWithFeaturesAndLimits: vi.fn(),
  listPlansWithFeaturesAndLimitsCached: vi.fn(),
  listAllFeatures: vi.fn(),
  createSupportSession: vi.fn(),
  createSubscriptionPreapproval: vi.fn(),
  markRestaurantDelivered: vi.fn(),
  triggerRemoteLicenseSync: vi.fn(),
  setRestaurantDeploymentUrl: vi.fn(),
}));

vi.mock("./_core/env", () => ({ ENV: { platformJwtSecret: "x".repeat(40), operatorToken: "", isProduction: false, mercadoPagoAccessToken: "TEST-ficticio" } }));
vi.mock("./db/auditLog", () => ({ recordPlatformAuditLog: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./db/restaurants", () => ({
  createRestaurantWithSubscription: vi.fn(),
  getRestaurantById: mocks.getRestaurantById,
  getRestaurantDetailForPanel: mocks.getRestaurantDetailForPanel,
  listRestaurantsForPanel: mocks.listRestaurantsForPanel,
  markRestaurantDelivered: mocks.markRestaurantDelivered,
  rotateApiKey: vi.fn(),
  setRestaurantDeploymentUrl: mocks.setRestaurantDeploymentUrl,
  setRestaurantStatus: vi.fn(),
  updateRestaurantContact: mocks.updateRestaurantContact,
}));
vi.mock("./db/platformAdmins", () => ({
  createPlatformAdmin: mocks.createPlatformAdmin,
  getPlatformAdminById: mocks.getPlatformAdminById,
  listPlatformAdmins: vi.fn(),
  setPlatformAdminActive: vi.fn(),
  updatePlatformAdmin: mocks.updatePlatformAdmin,
}));
vi.mock("./db/plans", () => ({
  getPlanByKey: vi.fn(),
  getPlanById: mocks.getPlanById,
  getFeatureById: mocks.getFeatureById,
  listAllFeatures: mocks.listAllFeatures,
  listPlansWithFeaturesAndLimits: mocks.listPlansWithFeaturesAndLimits,
  listPlansWithFeaturesAndLimitsCached: mocks.listPlansWithFeaturesAndLimitsCached,
  saveFeature: vi.fn(),
  savePlan: mocks.savePlan,
  setPlanFeature: mocks.setPlanFeature,
  setPlanLimit: vi.fn(),
}));
vi.mock("./db/subscriptions", () => ({
  assignPlan: vi.fn(),
  attachMercadoPagoPreapproval: vi.fn(),
  computeSnapshotForRestaurant: vi.fn(),
  getSubscriptionForRestaurant: vi.fn(),
  listSubscriptionEventsForRestaurant: vi.fn(),
  updateSubscriptionStatus: vi.fn(),
}));
vi.mock("./_core/remoteLicenseSync", () => ({ triggerRemoteLicenseSync: mocks.triggerRemoteLicenseSync }));
vi.mock("./_core/mercadoPagoBilling", () => ({ createSubscriptionPreapproval: mocks.createSubscriptionPreapproval }));
vi.mock("./_core/telegramService", () => ({ buildSupportEntryMessage: vi.fn(), buildSupportModeChangedMessage: vi.fn(), sendTelegramMessageAsync: vi.fn() }));
vi.mock("./db/supportSessions", () => ({
  createSupportSession: mocks.createSupportSession,
  endPendingSupportLinks: vi.fn(),
  findBlockingSupportSession: vi.fn().mockResolvedValue(undefined),
  getSupportSessionByIdAnyRestaurant: vi.fn(),
  listActiveSupportSessions: vi.fn().mockResolvedValue([]),
  markSupportSessionEnded: vi.fn(),
  setSupportSessionMode: vi.fn(),
}));

import { masterPanelRestaurantsRouter } from "./routers/masterPanel/restaurants";
import { masterPanelTeamRouter } from "./routers/masterPanel/team";
import { masterPanelPlansRouter } from "./routers/masterPanel/plans";
import { syncRouter } from "./routers/sync";
import { masterPanelSupportRouter } from "./routers/masterPanel/support";
import { masterPanelBillingRouter } from "./routers/masterPanel/billing";

type Admin = { id: number; email: string; role: "owner" | "member"; permissions: string[]; systemAccess?: string | null; securityEnabled?: boolean };
function ctxFor(admin: Admin): TrpcContext {
  const platformAdmin = { securityEnabled: false, systemAccess: null, ...admin, active: true };
  return { platformAdmin: { ...platformAdmin, systems: parseSystemAccess(platformAdmin.systemAccess, admin.role) }, req: { ip: "203.0.113.9" }, res: {} } as unknown as TrpcContext;
}

const ALL = [...GRANTABLE_MASTER_AREAS];
const OWNER_SEM_SEGUNDO_PASSO = ctxFor({ id: 1, email: "dono@x.com", role: "owner", permissions: ALL });
const OWNER_COM_SEGUNDO_PASSO = ctxFor({ id: 1, email: "dono@x.com", role: "owner", permissions: ALL, securityEnabled: true });
// Conta antiga, de antes dos vários sistemas (systemAccess nulo): só o Comandiva.
const MEMBRO_ANTIGO = ctxFor({ id: 2, email: "membro@x.com", role: "member", permissions: ["restaurantes", "equipe", "planos"] });
const MEMBRO_TECNOCEL = ctxFor({ id: 3, email: "loja@x.com", role: "member", permissions: ["restaurantes", "planos"], systemAccess: '["tecnocel"]', securityEnabled: true });

const LOJA = { id: 40, systemKey: "tecnocel", name: "Loja Centro", status: "active", deploymentUrl: "https://loja.exemplo.test" };
const RESTAURANTE = { id: 41, systemKey: "comandiva", name: "Pizzaria", status: "active", deploymentUrl: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getRestaurantById.mockImplementation(async (id: number) => (id === LOJA.id ? LOJA : id === RESTAURANTE.id ? RESTAURANTE : undefined));
  mocks.getRestaurantDetailForPanel.mockResolvedValue({ restaurant: {} });
  mocks.listRestaurantsForPanel.mockResolvedValue({ restaurants: [], total: 0 });
  mocks.createPlatformAdmin.mockResolvedValue({ id: 9 });
});

describe("regra de sistemas da conta", () => {
  it("owner vê todos; member sem marcação vê só o Comandiva; lista inválida não libera nada", () => {
    expect(parseSystemAccess(null, "owner")).toEqual(["comandiva", "tecnocel"]);
    expect(parseSystemAccess(null, "member")).toEqual(["comandiva"]);
    expect(parseSystemAccess('["tecnocel","outro"]', "member")).toEqual(["tecnocel"]);
    expect(parseSystemAccess("{quebrado", "member")).toEqual([]);
    expect(serializeSystemAccess(["tecnocel", "comandiva", "tecnocel"])).toBe('["comandiva","tecnocel"]');
  });
});

describe("clientes: acesso pelo sistema gravado no cliente", () => {
  it("membro só do Comandiva recebe FORBIDDEN no detalhe e na edição de uma loja do Tecnocel", async () => {
    const caller = masterPanelRestaurantsRouter.createCaller(MEMBRO_ANTIGO);
    await expect(caller.detail({ restaurantId: LOJA.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.updateContact({ restaurantId: LOJA.id, contactName: "X" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getRestaurantDetailForPanel).not.toHaveBeenCalled();
    expect(mocks.updateRestaurantContact).not.toHaveBeenCalled();
    await expect(caller.detail({ restaurantId: RESTAURANTE.id })).resolves.toBeTruthy();
  });

  it("membro do Tecnocel não abre restaurante do Comandiva", async () => {
    await expect(masterPanelRestaurantsRouter.createCaller(MEMBRO_TECNOCEL).detail({ restaurantId: RESTAURANTE.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("D-83: o Tecnocel exige o segundo passo cadastrado, mesmo para o owner", async () => {
    await expect(masterPanelRestaurantsRouter.createCaller(OWNER_SEM_SEGUNDO_PASSO).detail({ restaurantId: LOJA.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(masterPanelRestaurantsRouter.createCaller(OWNER_COM_SEGUNDO_PASSO).detail({ restaurantId: LOJA.id })).resolves.toBeTruthy();
    // O Comandiva continua como antes para quem não cadastrou.
    await expect(masterPanelRestaurantsRouter.createCaller(OWNER_SEM_SEGUNDO_PASSO).detail({ restaurantId: RESTAURANTE.id })).resolves.toBeTruthy();
  });

  it("a lista filtra pelo sistema pedido e recusa sistema não liberado", async () => {
    await expect(masterPanelRestaurantsRouter.createCaller(MEMBRO_ANTIGO).list({ systemKey: "tecnocel" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await masterPanelRestaurantsRouter.createCaller(MEMBRO_ANTIGO).list();
    expect(mocks.listRestaurantsForPanel).toHaveBeenLastCalledWith(expect.objectContaining({ systemKey: "comandiva" }));
    await masterPanelRestaurantsRouter.createCaller(OWNER_COM_SEGUNDO_PASSO).list({ systemKey: "tecnocel" });
    expect(mocks.listRestaurantsForPanel).toHaveBeenLastCalledWith(expect.objectContaining({ systemKey: "tecnocel" }));
  });

  it("cliente inexistente continua NOT_FOUND", async () => {
    await expect(masterPanelRestaurantsRouter.createCaller(OWNER_COM_SEGUNDO_PASSO).detail({ restaurantId: 999 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("equipe: sistemas só se concedem a partir dos próprios", () => {
  it("membro só do Comandiva não cria conta com o Tecnocel", async () => {
    await expect(
      masterPanelTeamRouter.createCaller(MEMBRO_ANTIGO).create({ name: "Novo", email: "n@x.com", password: "senha1234", role: "member", permissions: ["restaurantes"], systems: ["tecnocel"] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.createPlatformAdmin).not.toHaveBeenCalled();
  });

  it("membro não altera conta que enxerga um sistema que ele não tem", async () => {
    mocks.getPlatformAdminById.mockResolvedValue({ id: 7, name: "Loja", role: "member", permissions: ["restaurantes"], systems: ["tecnocel"] });
    await expect(masterPanelTeamRouter.createCaller(MEMBRO_ANTIGO).update({ adminId: 7, name: "Loja 2" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.updatePlatformAdmin).not.toHaveBeenCalled();
  });

  it("owner concede o Tecnocel e o valor chega ao banco", async () => {
    await masterPanelTeamRouter.createCaller(OWNER_COM_SEGUNDO_PASSO).create({ name: "Novo", email: "n@x.com", password: "senha1234", role: "member", permissions: ["restaurantes"], systems: ["tecnocel"] });
    expect(mocks.createPlatformAdmin).toHaveBeenCalledWith(expect.objectContaining({ systems: ["tecnocel"] }));
  });
});

describe("planos: cada sistema com os seus", () => {
  it("não liga recurso do Comandiva num plano do Tecnocel", async () => {
    mocks.getPlanById.mockResolvedValue({ id: 100, key: "tecnocel", systemKey: "tecnocel" });
    mocks.getFeatureById.mockResolvedValue({ featureId: "kitchen", systemKey: "comandiva" });
    await expect(masterPanelPlansRouter.createCaller(OWNER_COM_SEGUNDO_PASSO).setPlanFeature({ planId: 100, featureId: "kitchen", enabled: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.setPlanFeature).not.toHaveBeenCalled();
  });

  it("membro só do Comandiva não edita plano do Tecnocel", async () => {
    mocks.getPlanById.mockResolvedValue({ id: 100, key: "tecnocel", systemKey: "tecnocel" });
    await expect(
      masterPanelPlansRouter.createCaller(MEMBRO_ANTIGO).savePlan({ id: 100, name: "Mensalidade", priceCents: 1, position: 100, active: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.savePlan).not.toHaveBeenCalled();
  });

  it("plano novo do Tecnocel precisa de chave própria e posição a partir de 100", async () => {
    const caller = masterPanelPlansRouter.createCaller(OWNER_COM_SEGUNDO_PASSO);
    await expect(caller.savePlan({ key: "premium", systemKey: "tecnocel", name: "X", priceCents: 1, position: 100, active: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.savePlan({ key: "tecnocel", systemKey: "tecnocel", name: "X", priceCents: 1, position: 4, active: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    mocks.savePlan.mockResolvedValue({ id: 100 });
    await caller.savePlan({ key: "tecnocel", systemKey: "tecnocel", name: "Mensalidade", priceCents: 1, position: 100, active: true });
    expect(mocks.savePlan).toHaveBeenCalledWith(expect.objectContaining({ key: "tecnocel", systemKey: "tecnocel" }));
  });

  it("a lista do painel traz só os planos e recursos do sistema pedido", async () => {
    mocks.listPlansWithFeaturesAndLimits.mockResolvedValue([{ id: 1, systemKey: "comandiva" }, { id: 100, systemKey: "tecnocel" }]);
    mocks.listAllFeatures.mockResolvedValue([{ featureId: "kitchen", systemKey: "comandiva" }, { featureId: "tecnocel.os", systemKey: "tecnocel" }]);
    const result = await masterPanelPlansRouter.createCaller(MEMBRO_ANTIGO).list();
    expect(result.plans.map(plan => plan.id)).toEqual([1]);
    expect(result.features.map(feature => feature.featureId)).toEqual(["kitchen"]);
  });
});

describe("instância: só os planos do próprio sistema", () => {
  it("sync.plans de um restaurante não devolve plano do Tecnocel", async () => {
    mocks.listPlansWithFeaturesAndLimitsCached.mockResolvedValue([{ id: 1, systemKey: "comandiva" }, { id: 100, systemKey: "tecnocel" }]);
    const ctx = { restaurant: { id: 41, systemKey: "comandiva", status: "active" }, platformAdmin: null, req: { ip: "203.0.113.9" }, res: {} } as unknown as TrpcContext;
    const plans = await syncRouter.createCaller(ctx).plans();
    expect(plans.map(plan => plan.id)).toEqual([1]);
  });
});

describe("Tecnocel: ações que chegam nas próximas fases ficam recusadas no servidor", () => {
  it("fase 4: o modo suporte abre para a loja e o link leva o número do cliente; sem o segundo passo, recusa", async () => {
    mocks.createSupportSession.mockResolvedValue({ id: 7, token: "t".repeat(43), expiresAt: Date.now() + 3_600_000 });
    await expect(
      masterPanelSupportRouter.createCaller(OWNER_SEM_SEGUNDO_PASSO).start({ restaurantId: LOJA.id, reason: "Ajuda com a configuração da loja", mode: "leitura" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.createSupportSession).not.toHaveBeenCalled();
    const { entryUrl } = await masterPanelSupportRouter.createCaller(OWNER_COM_SEGUNDO_PASSO).start({ restaurantId: LOJA.id, reason: "Ajuda com a configuração da loja", mode: "leitura" });
    expect(entryUrl).toBe(`${LOJA.deploymentUrl}/suporte/entrar#token=${"t".repeat(43)}&cliente=${LOJA.id}`);
  });

  it("entrega recusa a loja, mesmo para o owner com o segundo passo (o teste dela começa no cadastro, D-86)", async () => {
    const restaurantsCaller = masterPanelRestaurantsRouter.createCaller(OWNER_COM_SEGUNDO_PASSO);
    await expect(restaurantsCaller.markDelivered({ restaurantId: LOJA.id })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.markRestaurantDelivered).not.toHaveBeenCalled();
  });

  it("fase 5: a cobrança passa a valer para a loja (o servidor segue exigindo o que exige de todos)", async () => {
    // Sem e-mail de contato a cobrança para antes do Mercado Pago, como no Comandiva; o que importa é não ser mais a
    // recusa por sistema (PRECONDITION_FAILED).
    const chamada = masterPanelBillingRouter.createCaller(OWNER_COM_SEGUNDO_PASSO).startMercadoPagoSubscription({ restaurantId: LOJA.id });
    await expect(chamada).rejects.not.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.createSubscriptionPreapproval).not.toHaveBeenCalled();
  });

  it("fase 3: a sincronização com a instância vale para a loja, e trocar só a chave aqui é recusado", async () => {
    mocks.triggerRemoteLicenseSync.mockResolvedValue({ triggered: true });
    const restaurantsCaller = masterPanelRestaurantsRouter.createCaller(OWNER_COM_SEGUNDO_PASSO);
    await expect(restaurantsCaller.forceSyncRemote({ restaurantId: LOJA.id })).resolves.toEqual({ triggered: true });
    expect(mocks.triggerRemoteLicenseSync).toHaveBeenCalledWith(LOJA.deploymentUrl);
    await expect(restaurantsCaller.rotateApiKey({ restaurantId: LOJA.id })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    // A URL da loja vem de TECNOCEL_URL: nem o owner com o segundo passo aponta a loja para outro endereço.
    await expect(restaurantsCaller.updateDeploymentUrl({ restaurantId: LOJA.id, deploymentUrl: "https://outra.exemplo.test" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(restaurantsCaller.updateDeploymentUrl({ restaurantId: LOJA.id, deploymentUrl: null })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.setRestaurantDeploymentUrl).not.toHaveBeenCalled();
  });

  it("no Comandiva a entrega continua funcionando", async () => {
    mocks.markRestaurantDelivered.mockResolvedValue({ alreadyDelivered: false });
    await masterPanelRestaurantsRouter.createCaller(OWNER_SEM_SEGUNDO_PASSO).markDelivered({ restaurantId: RESTAURANTE.id }).catch(() => undefined);
    expect(mocks.markRestaurantDelivered).toHaveBeenCalledWith(RESTAURANTE.id, expect.any(String));
  });
});
