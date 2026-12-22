import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { GRANTABLE_MASTER_AREAS } from "./_core/permissions";
import { parseSystemAccess } from "../shared/systems";

/**
 * Fase 3 do plano MASTER_LOJAS (contrato em Loja de celular/docs/PLATFORM_API.md 3.1 e 5): o adaptador assina o
 * cadastro e trata 200, 201, 401, 409 e 422; o painel cria a loja e reenvia sem duplicar nem dessincronizar a chave.
 */
const SEGREDO = "segredo-do-cadastro-do-tecnocel-com-32+";
const env = vi.hoisted(() => ({
  ENV: { platformJwtSecret: "x".repeat(40), operatorToken: "", isProduction: false, tecnocelUrl: "https://lojas.exemplo.test", tecnocelProvisionSecret: "", tecnocelAllowHttp: false },
}));
const mocks = vi.hoisted(() => ({
  getRestaurantById: vi.fn(),
  createRestaurantWithSubscription: vi.fn(),
  setRestaurantApiKey: vi.fn(),
  ensureTecnocelBasePlan: vi.fn(),
  recordPlatformAuditLog: vi.fn(),
}));
vi.mock("./_core/env", () => env);
vi.mock("./db/auditLog", () => ({ recordPlatformAuditLog: mocks.recordPlatformAuditLog }));
vi.mock("./db/restaurants", () => ({
  getRestaurantById: mocks.getRestaurantById,
  createRestaurantWithSubscription: mocks.createRestaurantWithSubscription,
  setRestaurantApiKey: mocks.setRestaurantApiKey,
}));
vi.mock("./db/plans", () => ({ ensureTecnocelBasePlan: mocks.ensureTecnocelBasePlan }));

import { provisionTecnocelStore, signTecnocelRequest } from "./_core/tecnocelProvision";
import { masterPanelTecnocelStoresRouter } from "./routers/masterPanel/tecnocelStores";

const PEDIDO = { clientId: 40, storeName: "Loja Centro", adminName: "Dona", adminEmail: "dona@loja.test", apiKey: `rk_live_${"a".repeat(64)}`, operator: "master.1" };
const fetchMock = vi.fn();

function resposta(status: number, corpo: unknown = {}): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
}

type Admin = { id: number; email: string; role: "owner" | "member"; systemAccess?: string | null; securityEnabled?: boolean };
function ctxFor(admin: Admin): TrpcContext {
  const platformAdmin = { securityEnabled: true, systemAccess: null, permissions: [...GRANTABLE_MASTER_AREAS], ...admin, active: true };
  return { platformAdmin: { ...platformAdmin, systems: parseSystemAccess(platformAdmin.systemAccess, admin.role) }, req: { ip: "203.0.113.9" }, res: {} } as unknown as TrpcContext;
}
const OWNER = ctxFor({ id: 1, email: "dono@x.com", role: "owner" });
const OWNER_SEM_SEGUNDO_PASSO = ctxFor({ id: 1, email: "dono@x.com", role: "owner", securityEnabled: false });
const MEMBRO_TECNOCEL = ctxFor({ id: 3, email: "loja@x.com", role: "member", systemAccess: '["tecnocel"]' });
const MEMBRO_COMANDIVA = ctxFor({ id: 2, email: "rest@x.com", role: "member", systemAccess: '["comandiva"]' });

beforeEach(() => {
  vi.clearAllMocks();
  env.ENV.tecnocelProvisionSecret = SEGREDO;
  env.ENV.tecnocelUrl = "https://lojas.exemplo.test";
  env.ENV.tecnocelAllowHttp = false;
  vi.stubGlobal("fetch", fetchMock);
  mocks.ensureTecnocelBasePlan.mockResolvedValue({ key: "tecnocel", systemKey: "tecnocel" });
  mocks.createRestaurantWithSubscription.mockResolvedValue({ restaurantId: 40, apiKey: PEDIDO.apiKey });
  mocks.getRestaurantById.mockResolvedValue({ id: 40, systemKey: "tecnocel", name: "Loja Centro", contactName: "Dona", contactEmail: "Dona@Loja.test" });
});
afterEach(() => vi.unstubAllGlobals());

describe("adaptador do cadastro no Tecnocel", () => {
  it("assina timestamp, nonce e o corpo exato, sem seguir redirecionamento, e devolve 201", async () => {
    fetchMock.mockResolvedValue(resposta(201, { storeId: 7, temporaryPassword: "Senha123Temporar" }));
    await expect(provisionTecnocelStore(PEDIDO)).resolves.toEqual({ ok: true, created: true, storeId: 7, temporaryPassword: "Senha123Temporar" });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://lojas.exemplo.test/platform/stores");
    expect(init.redirect).toBe("manual");
    const h = init.headers;
    expect(h["X-Tecnocel-Nonce"]).toMatch(/^[0-9a-f]{32}$/);
    expect(Math.abs(Number(h["X-Tecnocel-Timestamp"]) - Date.now() / 1000)).toBeLessThan(5);
    const esperada = createHmac("sha256", SEGREDO).update(`${h["X-Tecnocel-Timestamp"]}\n${h["X-Tecnocel-Nonce"]}\n${init.body as string}`).digest("hex");
    expect(h["X-Tecnocel-Signature"]).toBe(esperada);
    expect(JSON.parse(init.body as string)).toEqual(PEDIDO);
    expect(signTecnocelRequest("k", "1", "n", "b")).toBe(createHmac("sha256", "k").update("1\nn\nb").digest("hex"));
  });

  it("200 é reenvio (sem senha quando o administrador já entrou)", async () => {
    fetchMock.mockResolvedValue(resposta(200, { storeId: 7, temporaryPassword: null }));
    await expect(provisionTecnocelStore(PEDIDO)).resolves.toEqual({ ok: true, created: false, storeId: 7, temporaryPassword: null });
  });

  it.each([
    [401, {}, "unauthorized"],
    [409, { code: "email_taken" }, "conflict"],
    [409, { code: "store_name_taken" }, "conflict"],
    [422, { errors: {} }, "invalid"],
    [500, {}, "unavailable"],
    [302, {}, "unavailable"],
  ])("HTTP %i vira %s", async (status, corpo, kind) => {
    fetchMock.mockResolvedValue(resposta(status, corpo));
    await expect(provisionTecnocelStore(PEDIDO)).resolves.toMatchObject({ ok: false, kind });
  });

  it("409 diz se foi o e-mail ou o nome; resposta 201 malformada não vira sucesso", async () => {
    fetchMock.mockResolvedValue(resposta(409, { code: "email_taken" }));
    await expect(provisionTecnocelStore(PEDIDO)).resolves.toMatchObject({ message: expect.stringContaining("e-mail") });
    fetchMock.mockResolvedValue(resposta(201, { storeId: "7" }));
    await expect(provisionTecnocelStore(PEDIDO)).resolves.toMatchObject({ ok: false, kind: "unavailable" });
  });

  it("rede fora vira unavailable", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(provisionTecnocelStore(PEDIDO)).resolves.toMatchObject({ ok: false, kind: "unavailable" });
  });

  it.each([
    ["segredo curto", () => { env.ENV.tecnocelProvisionSecret = "curto"; }],
    ["sem URL", () => { env.ENV.tecnocelUrl = ""; }],
    ["http sem permissão", () => { env.ENV.tecnocelUrl = "http://localhost:8080"; }],
    ["endereço interno", () => { env.ENV.tecnocelUrl = "https://192.168.0.10"; }],
  ])("%s: não chama a rede", async (_nome, preparar) => {
    preparar();
    await expect(provisionTecnocelStore(PEDIDO)).resolves.toMatchObject({ ok: false, kind: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("http://localhost só com TECNOCEL_ALLOW_HTTP fora de produção (teste local)", async () => {
    env.ENV.tecnocelUrl = "http://localhost:8080";
    env.ENV.tecnocelAllowHttp = true;
    fetchMock.mockResolvedValue(resposta(201, { storeId: 1, temporaryPassword: "x" }));
    await expect(provisionTecnocelStore(PEDIDO)).resolves.toMatchObject({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:8080/platform/stores");
  });
});

describe("painel: cadastro e reenvio da loja", () => {
  const novo = { storeName: "Loja Centro", monthlyPriceCents: 12990, adminName: "Dona", adminEmail: "Dona@Loja.test" };

  it("cria o cliente do Tecnocel e a loja na instância; a senha volta só na resposta", async () => {
    fetchMock.mockResolvedValue(resposta(201, { storeId: 7, temporaryPassword: "Senha123Temporar" }));
    const r = await masterPanelTecnocelStoresRouter.createCaller(MEMBRO_TECNOCEL).create(novo);

    expect(r).toEqual({ restaurantId: 40, provisioned: true, message: null, temporaryPassword: "Senha123Temporar" });
    expect(mocks.createRestaurantWithSubscription).toHaveBeenCalledWith(expect.objectContaining({ systemKey: "tecnocel", planKey: "tecnocel", monthlyPriceCents: 12990, deploymentUrl: "https://lojas.exemplo.test", contactEmail: "dona@loja.test" }));
    const corpo = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(corpo).toMatchObject({ clientId: 40, adminEmail: "dona@loja.test", operator: "master.3" });
    expect(JSON.stringify(mocks.recordPlatformAuditLog.mock.calls)).not.toContain("Senha123Temporar");
  });

  it("instância fora do ar: o cliente fica registrado e a resposta explica o reenvio", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const r = await masterPanelTecnocelStoresRouter.createCaller(OWNER).create(novo);
    expect(r).toMatchObject({ restaurantId: 40, provisioned: false, temporaryPassword: null, message: expect.stringContaining("Reenviar") });
  });

  it("aceita mensalidade zero (loja sem cobrança, D-88)", async () => {
    fetchMock.mockResolvedValue(resposta(201, { storeId: 7, temporaryPassword: "SenhaTemporaria1" }));
    await masterPanelTecnocelStoresRouter.createCaller(OWNER).create({ ...novo, monthlyPriceCents: 0 });
    expect(mocks.createRestaurantWithSubscription).toHaveBeenCalledWith(expect.objectContaining({ monthlyPriceCents: 0 }));
  });

  it("recusa valor negativo, conta sem o Tecnocel e owner sem o segundo passo", async () => {
    await expect(masterPanelTecnocelStoresRouter.createCaller(OWNER).create({ ...novo, monthlyPriceCents: -1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(masterPanelTecnocelStoresRouter.createCaller(MEMBRO_COMANDIVA).create(novo)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(masterPanelTecnocelStoresRouter.createCaller(OWNER_SEM_SEGUNDO_PASSO).create(novo)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.createRestaurantWithSubscription).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reenvio: a chave nova só é gravada aqui depois que o Tecnocel aceitou", async () => {
    fetchMock.mockResolvedValue(resposta(200, { storeId: 7, temporaryPassword: "NovaSenhaTempora" }));
    await expect(masterPanelTecnocelStoresRouter.createCaller(OWNER).resend({ restaurantId: 40 })).resolves.toEqual({ created: false, temporaryPassword: "NovaSenhaTempora" });
    const enviada = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string).apiKey as string;
    expect(enviada).toMatch(/^rk_live_[0-9a-f]{64}$/);
    expect(mocks.setRestaurantApiKey).toHaveBeenCalledWith(40, enviada);

    vi.clearAllMocks();
    fetchMock.mockResolvedValue(resposta(401));
    await expect(masterPanelTecnocelStoresRouter.createCaller(OWNER).resend({ restaurantId: 40 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.setRestaurantApiKey).not.toHaveBeenCalled();
  });

  it("reenvio é só para owner e só para loja do Tecnocel", async () => {
    await expect(masterPanelTecnocelStoresRouter.createCaller(MEMBRO_TECNOCEL).resend({ restaurantId: 40 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    mocks.getRestaurantById.mockResolvedValue({ id: 41, systemKey: "comandiva", name: "Pizzaria", contactName: "A", contactEmail: "a@b.test" });
    await expect(masterPanelTecnocelStoresRouter.createCaller(OWNER).resend({ restaurantId: 41 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("mesmo e-mail em mais de uma loja: só quando o Master libera", () => {
  const novo = { storeName: "Loja Dois", monthlyPriceCents: 12990, adminName: "Dona", adminEmail: "dona@loja.test" };
  const corpo = () => JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string) as Record<string, unknown>;

  it("sem marcar, o pedido não libera nada; marcado por owner, libera no cadastro e no reenvio", async () => {
    fetchMock.mockImplementation(async () => resposta(201, { storeId: 7, temporaryPassword: "SenhaTemporaria1" }));
    await masterPanelTecnocelStoresRouter.createCaller(OWNER).create(novo);
    expect(corpo()).not.toHaveProperty("allowSharedEmail");
    fetchMock.mockClear();
    await masterPanelTecnocelStoresRouter.createCaller(OWNER).create({ ...novo, allowSharedEmail: true });
    expect(corpo()).toMatchObject({ allowSharedEmail: true });
    fetchMock.mockClear();
    await masterPanelTecnocelStoresRouter.createCaller(OWNER).resend({ restaurantId: 40, allowSharedEmail: true });
    expect(corpo()).toMatchObject({ allowSharedEmail: true });
  });

  it("libera para uma loja que já existe, assinado, e registra na auditoria", async () => {
    fetchMock.mockResolvedValue(resposta(200, { released: true }));
    await expect(masterPanelTecnocelStoresRouter.createCaller(OWNER).releaseEmail({ restaurantId: 40, email: " Dono@Loja.test " })).resolves.toEqual({ email: "dono@loja.test" });
    expect(fetchMock.mock.calls[0][0]).toBe("https://lojas.exemplo.test/platform/stores/release-email");
    expect(corpo()).toEqual({ action: "release-email", clientId: 40, email: "dono@loja.test", operator: "master.1" });
    expect(mocks.recordPlatformAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "tecnocel.email_released" }));
  });

  it("recusa do Tecnocel vira erro; membro não libera nem no cadastro", async () => {
    fetchMock.mockResolvedValue(resposta(404));
    await expect(masterPanelTecnocelStoresRouter.createCaller(OWNER).releaseEmail({ restaurantId: 40, email: "a@b.test" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    fetchMock.mockClear();
    await expect(masterPanelTecnocelStoresRouter.createCaller(MEMBRO_TECNOCEL).releaseEmail({ restaurantId: 40, email: "a@b.test" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(masterPanelTecnocelStoresRouter.createCaller(MEMBRO_TECNOCEL).create({ ...novo, allowSharedEmail: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.createRestaurantWithSubscription).not.toHaveBeenCalled();
  });
});
