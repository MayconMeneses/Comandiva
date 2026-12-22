import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { GRANTABLE_MASTER_AREAS } from "./_core/permissions";
import { parseSystemAccess } from "../shared/systems";

/** Exclusão definitiva de loja do Tecnocel: senha do Master, ordem das etapas e nada apagado quando algo falha. */
const env = vi.hoisted(() => ({
  ENV: { platformJwtSecret: "x".repeat(40), operatorToken: "", isProduction: false, tecnocelUrl: "https://lojas.exemplo.test", tecnocelProvisionSecret: "segredo-do-cadastro-do-tecnocel-com-32+", tecnocelAllowHttp: false },
}));
const order = vi.hoisted(() => [] as string[]);
const mocks = vi.hoisted(() => ({ getRestaurantById: vi.fn(), setRestaurantStatus: vi.fn(), deleteTecnocelRestaurant: vi.fn(), recordPlatformAuditLog: vi.fn() }));
vi.mock("./_core/env", () => env);
vi.mock("./_core/platformPassword", () => ({ verifyPlatformPassword: async (password: string) => password === "senha-certa" }));
vi.mock("./db/platformAdminSecurity", () => ({ getPlatformAdminSecurityRecord: async (id: number) => ({ id, active: true, passwordHash: "h" }) }));
vi.mock("./db/auditLog", () => ({ recordPlatformAuditLog: mocks.recordPlatformAuditLog }));
vi.mock("./db/restaurants", () => ({ getRestaurantById: mocks.getRestaurantById, setRestaurantStatus: mocks.setRestaurantStatus, createRestaurantWithSubscription: vi.fn(), setRestaurantApiKey: vi.fn() }));
vi.mock("./db/plans", () => ({ ensureTecnocelBasePlan: vi.fn() }));
vi.mock("./db/deleteRestaurant", () => ({ deleteTecnocelRestaurant: mocks.deleteTecnocelRestaurant }));

import { masterPanelTecnocelStoresRouter } from "./routers/masterPanel/tecnocelStores";

const fetchMock = vi.fn();
let nextId = 100;
function caller(role: "owner" | "member" = "owner") {
  const id = nextId++;
  const platformAdmin = { id, email: "dono@x.com", role, active: true, securityEnabled: true, permissions: [...GRANTABLE_MASTER_AREAS], systemAccess: '["tecnocel"]', systems: parseSystemAccess('["tecnocel"]', role) };
  return masterPanelTecnocelStoresRouter.createCaller({ platformAdmin, req: { ip: `203.0.113.${id % 250}`, headers: {} }, res: {} } as unknown as TrpcContext);
}
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const actions = () => mocks.recordPlatformAuditLog.mock.calls.map(([entry]) => (entry as { action: string }).action);

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () => { order.push("tecnocel"); return reply(200, { storeId: 7, filesRemoved: true }); });
  mocks.getRestaurantById.mockResolvedValue({ id: 40, systemKey: "tecnocel", name: "Loja Centro" });
  mocks.setRestaurantStatus.mockImplementation(async () => { order.push("cobranca"); });
  mocks.deleteTecnocelRestaurant.mockImplementation(async () => { order.push("master"); return { payments: 2, paidCents: 25980 }; });
});

describe("excluir loja do Tecnocel", () => {
  it("com a senha certa: cancela a cobrança, apaga no Tecnocel e só então no Master", async () => {
    await expect(caller().delete({ restaurantId: 40, password: "senha-certa" })).resolves.toEqual({ name: "Loja Centro", filesRemoved: true });
    expect(order).toEqual(["cobranca", "tecnocel", "master"]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://lojas.exemplo.test/platform/stores/delete");
    expect(init.headers["X-Tecnocel-Signature"]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(init.body as string)).toMatchObject({ action: "delete-store", clientId: 40, operator: expect.stringMatching(/^master\.\d+$/) });
    expect(actions()).toEqual(["tecnocel.store_deleted"]);
    expect(JSON.stringify([mocks.recordPlatformAuditLog.mock.calls, init.body])).not.toContain("senha-certa");
  });

  it("senha errada: nada acontece, fica na auditoria e trava depois de 5 tentativas", async () => {
    const same = caller();
    for (let i = 0; i < 5; i++) await expect(same.delete({ restaurantId: 40, password: "errada" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(same.delete({ restaurantId: 40, password: "senha-certa" })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(order).toEqual([]);
    expect(actions()).toEqual(Array(5).fill("tecnocel.store_delete_denied"));
  });

  it("só owner, e só loja do Tecnocel", async () => {
    await expect(caller("member").delete({ restaurantId: 40, password: "senha-certa" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    mocks.getRestaurantById.mockResolvedValue({ id: 41, systemKey: "comandiva", name: "Pizzaria" });
    await expect(caller().delete({ restaurantId: 41, password: "senha-certa" })).rejects.toBeTruthy();
    expect(order).toEqual([]);
  });

  it("Mercado Pago recusou: não chama o Tecnocel nem apaga aqui", async () => {
    mocks.setRestaurantStatus.mockRejectedValue(new Error("MP"));
    await expect(caller().delete({ restaurantId: 40, password: "senha-certa" })).rejects.toBeTruthy();
    expect(order).toEqual([]);
  });

  it.each([[401], [422], [500], [302]])("Tecnocel respondeu %i: nada é apagado no Master e a mensagem explica", async status => {
    fetchMock.mockReset().mockResolvedValue(reply(status));
    await expect(caller().delete({ restaurantId: 40, password: "senha-certa" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("não foi excluída") });
    expect(mocks.deleteTecnocelRestaurant).not.toHaveBeenCalled();
    expect(actions()).toEqual(["tecnocel.store_delete_failed"]);
  });

  it("resposta 200 sem o campo esperado não vale como exclusão", async () => {
    fetchMock.mockReset().mockResolvedValue(reply(200, {}));
    await expect(caller().delete({ restaurantId: 40, password: "senha-certa" })).rejects.toBeTruthy();
    expect(mocks.deleteTecnocelRestaurant).not.toHaveBeenCalled();
  });

  it("loja já excluída lá: termina aqui; arquivo que sobrou é tentado de novo com o número da loja", async () => {
    fetchMock.mockReset().mockResolvedValue(reply(200, { storeId: null, filesRemoved: null }));
    await expect(caller().delete({ restaurantId: 40, password: "senha-certa" })).resolves.toMatchObject({ filesRemoved: true });

    fetchMock.mockReset().mockResolvedValueOnce(reply(200, { storeId: 7, filesRemoved: false })).mockResolvedValueOnce(reply(200, { storeId: null, filesRemoved: false }));
    await expect(caller().delete({ restaurantId: 40, password: "senha-certa" })).resolves.toMatchObject({ filesRemoved: false });
    expect(JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string)).toMatchObject({ storeId: 7 });
  });
});
