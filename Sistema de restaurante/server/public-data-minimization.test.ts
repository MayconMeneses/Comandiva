import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

/**
 * Auditoria de segurança 2026-10-10: rotas PÚBLICAS devolvem o mínimo.
 *  - catalog.settings não entrega pixKey/pixQrCodeUrl (chave Pix pode ser CPF/celular do dono);
 *  - customer.lookupByPhone (nome + último endereço de quem tivesse o telefone digitado) deixou de existir em 2026-12-22: o checkout lê do próprio aparelho;
 *  - customer.saveProfile público (devolvia o cadastro completo e não tinha uso) deixou de existir;
 *  - a versão completa existe só pra equipe logada (admin.lookupCustomerByPhone).
 */
const mocks = vi.hoisted(() => ({
  getLicenseSnapshot: vi.fn(),
  getStoreSettingsCached: vi.fn(),
  getCustomerByPhone: vi.fn(),
}));
vi.mock("./_core/license", () => ({ getLicenseSnapshot: mocks.getLicenseSnapshot }));
vi.mock("./db", () => ({ getStoreSettingsCached: mocks.getStoreSettingsCached, getCustomerByPhone: mocks.getCustomerByPhone }));

import { appRouter } from "./routers";

const publicContext = { user: null, req: { ip: "203.0.113.90", protocol: "https", headers: {} }, res: {} } as unknown as TrpcContext;
const staffContext = {
  user: { id: 30, openId: "staff_balcao", name: "Balcão", email: null, loginMethod: "restaurant", role: "staff" as const, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() },
  supportSession: null,
  req: { ip: "203.0.113.91", protocol: "https", headers: {} },
  res: {},
} as unknown as TrpcContext;

const fullCustomer = {
  id: 7,
  name: "Maria Aparecida da Silva",
  phone: "85999991234",
  phoneVerifiedAt: null,
  addresses: [{ id: 1, street: "Rua das Flores", number: "100", neighborhood: "Centro", city: "Croatá", state: "CE", postalCode: "62390000", complement: null, reference: "Casa azul" }],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getLicenseSnapshot.mockResolvedValue({ features: [] });
});

describe("catalog.settings (pública) não expõe a chave Pix", () => {
  it("remove pixKey e pixQrCodeUrl e mantém o resto", async () => {
    mocks.getStoreSettingsCached.mockResolvedValue({ id: 1, storeName: "Comandiva", isAcceptingOrders: true, pixKey: "123.456.789-00", pixQrCodeUrl: "https://x/qr.png", colorTheme: "classico" });
    const result = await appRouter.createCaller(publicContext).catalog.settings();
    expect(result).not.toHaveProperty("pixKey");
    expect(result).not.toHaveProperty("pixQrCodeUrl");
    expect(JSON.stringify(result)).not.toContain("123.456.789-00");
    expect(result).toMatchObject({ storeName: "Comandiva", isAcceptingOrders: true, colorTheme: "classico", offlineResilienceEnabled: false });
  });
});

describe("cadastro de cliente não tem rota pública", () => {
  it("não há consulta nem gravação pública de cadastro", () => {
    expect(Object.keys(appRouter._def.procedures)).not.toContain("customer.saveProfile");
    expect(Object.keys(appRouter._def.procedures)).not.toContain("customer.lookupByPhone");
    expect(Object.keys(appRouter._def.procedures)).toContain("admin.lookupCustomerByPhone");
  });
});

describe("admin.lookupCustomerByPhone (balcão)", () => {
  it("anônimo não consulta", async () => {
    await expect(appRouter.createCaller(publicContext).admin.lookupCustomerByPhone({ phone: "85999991234" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getCustomerByPhone).not.toHaveBeenCalled();
  });

  it("equipe logada recebe nome completo e endereços pra preencher o pedido", async () => {
    mocks.getCustomerByPhone.mockResolvedValue(fullCustomer);
    const result = await appRouter.createCaller(staffContext).admin.lookupCustomerByPhone({ phone: "85999991234" });
    expect(result?.name).toBe("Maria Aparecida da Silva");
    expect(result?.addresses[0]?.street).toBe("Rua das Flores");
  });
});
