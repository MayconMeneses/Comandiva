import { beforeEach, describe, expect, it, vi } from "vitest";

/** Regras do plano Essencial (chave `basico`): 1 administrador + 1 atendente, sem mesas, histórico de 24 h. */
const mocks = vi.hoisted(() => ({ getLicenseSnapshot: vi.fn(), getLicenseUsage: vi.fn(), fetchPlanCatalog: vi.fn(), changeSubscriptionPlan: vi.fn(), getLocalUsageCounts: vi.fn() }));
vi.mock("./_core/license", async original => ({ ...(await original<typeof import("./_core/license")>()), ...mocks }));
vi.mock("./db/license", async original => ({ ...(await original<typeof import("./db/license")>()), getLocalUsageCounts: mocks.getLocalUsageCounts, lockLicenseSingletonRow: vi.fn() }));
vi.mock("./db/client", async original => ({ ...(await original<typeof import("./db/client")>()), getDb: async () => ({ transaction: (run: (tx: unknown) => unknown) => run({}) }) }));

import type { TrpcContext } from "./_core/context";
import { getOrderHistoryFloor } from "./_core/orderHistoryWindow";
import { assertUsageFitsPlan, assertWithinPlanLimit, assertWithinPlanLimitAndInsert } from "./_core/planLimits";
import { appRouter } from "./routers";

const ESSENCIAL = { planKey: "basico", planName: "Essencial", status: "active", features: ["orders_panel", "offline_resilience"], limits: { users: 2, users_admin: 1, users_staff: 1, tables: 0 }, lockedFeatures: { order_history: { requiredPlanKey: "essencial", requiredPlanName: "Entrada" }, tables_qr: { requiredPlanKey: "essencial", requiredPlanName: "Entrada" }, kitchen: { requiredPlanKey: "profissional", requiredPlanName: "Profissional" } } };
const PROFISSIONAL = { ...ESSENCIAL, planKey: "profissional", planName: "Profissional", features: ["orders_panel", "order_history", "kitchen", "tables_qr"], limits: { users: 8, tables: 12 }, lockedFeatures: {} };
const CATALOG = [
  { key: "basico", name: "Essencial", limits: ESSENCIAL.limits },
  { key: "essencial", name: "Entrada", limits: { users: 2, tables: 4 } },
  { key: "profissional", name: "Profissional", limits: { users: 8, tables: 12 } },
  { key: "premium", name: "Premium", limits: { users: null, tables: null } },
];
const context = (role: "admin" | "staff") => ({ user: { id: 1, role, name: "Teste" }, supportSession: null, req: { ip: "203.0.113.77", protocol: "https", headers: {} }, res: {} }) as unknown as TrpcContext;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getLicenseSnapshot.mockResolvedValue(ESSENCIAL);
  mocks.fetchPlanCatalog.mockResolvedValue(CATALOG);
});

describe("limite por perfil", () => {
  it("aceita o atendente quando só há o administrador, e recusa o segundo administrador", async () => {
    mocks.getLocalUsageCounts.mockResolvedValue({ users: 1, users_admin: 1, users_staff: 0, tables: 0 });
    const insert = vi.fn().mockResolvedValue({ id: 9 });
    await expect(assertWithinPlanLimitAndInsert("users", insert, "admin")).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("administrador") });
    expect(insert).not.toHaveBeenCalled();
    await expect(assertWithinPlanLimitAndInsert("users", insert, "staff")).resolves.toEqual({ id: 9 });
  });

  it("recusa reativar um segundo atendente", async () => {
    mocks.getLicenseUsage.mockResolvedValue({ users: 1, users_admin: 0, users_staff: 1, tables: 0 });
    await expect(assertWithinPlanLimit("users", "staff")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(assertWithinPlanLimit("users", "admin")).resolves.toBeUndefined();
  });

  it("não aceita nenhuma mesa", async () => {
    mocks.getLicenseUsage.mockResolvedValue({ users: 1, users_admin: 1, users_staff: 0, tables: 0 });
    await expect(assertWithinPlanLimit("tables")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("troca de plano confere o que está em uso", () => {
  beforeEach(() => mocks.getLicenseSnapshot.mockResolvedValue(PROFISSIONAL));

  it("recusa com a lista do que passa do limite", async () => {
    mocks.getLicenseUsage.mockResolvedValue({ users: 5, users_admin: 2, users_staff: 3, tables: 6 });
    const error = await assertUsageFitsPlan("basico").catch(reason => reason);
    expect(error).toMatchObject({ code: "BAD_REQUEST" });
    for (const part of ["5 contas de equipe", "2 conta(s) de administrador", "3 conta(s) de atendente", "6 mesas", "Nada será apagado"]) expect(error.message).toContain(part);
  });

  it("deixa passar quando cabe, para cima ou para baixo", async () => {
    mocks.getLicenseUsage.mockResolvedValue({ users: 2, users_admin: 1, users_staff: 1, tables: 0 });
    for (const key of ["basico", "essencial", "premium"]) await expect(assertUsageFitsPlan(key)).resolves.toBeUndefined();
  });

  it("escolher o plano atual passa sem conferir (desfaz a troca agendada)", async () => {
    mocks.getLicenseUsage.mockResolvedValue({ users: 99, tables: 99 });
    await expect(assertUsageFitsPlan("profissional")).resolves.toBeUndefined();
  });

  it("sem o catálogo do Master, não troca às cegas", async () => {
    mocks.fetchPlanCatalog.mockResolvedValue([]);
    await expect(assertUsageFitsPlan("basico")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("histórico de pedidos", () => {
  const now = 1_800_000_000_000; const day = 24 * 60 * 60 * 1000;
  const floor = () => getOrderHistoryFloor(context("admin"), now);

  it("o admin do Essencial vê 24 h; o do Entrada para cima vê tudo", async () => {
    expect(await floor()).toBe(now - day);
    mocks.getLicenseSnapshot.mockResolvedValue(PROFISSIONAL);
    expect(await floor()).toBeUndefined();
  });

  it("assinatura encerrada e Master antigo não escondem pedidos do dono", async () => {
    mocks.getLicenseSnapshot.mockResolvedValue({ ...ESSENCIAL, features: [] });
    expect(await floor()).toBeUndefined();
    mocks.getLicenseSnapshot.mockResolvedValue({ ...ESSENCIAL, lockedFeatures: { kitchen: ESSENCIAL.lockedFeatures.kitchen } });
    expect(await floor()).toBeUndefined();
  });
});

describe("rotas fora do Essencial respondem acesso negado, mesmo para o admin", () => {
  const api = appRouter.createCaller(context("admin")).admin;
  const calls: Record<string, () => Promise<unknown>> = {
    "gráfico de movimento": () => api.revenueTrend({ granularity: "month" }),
    mesas: () => api.tables(),
    promoções: () => api.promotions(),
    eventos: () => api.events(),
  };
  for (const [name, call] of Object.entries(calls)) {
    it(name, async () => { await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("plano Essencial") }); });
  }

  it("atendente não gerencia equipe nem troca o plano", async () => {
    const staff = appRouter.createCaller(context("staff"));
    await expect(staff.admin.changePlan({ planKey: "premium", payerEmail: "teste@teste.local" } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(staff.team.create({ name: "Fulano", username: "fulano", password: "senha-de-teste-1", role: "staff" } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.changeSubscriptionPlan).not.toHaveBeenCalled();
  });
});
