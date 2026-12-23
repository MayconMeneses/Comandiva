import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { effectiveKitchenTv, type KitchenSettingsState } from "../shared/kitchenTv";

/** Cozinha do Comandiva (Kitchen TV, entrega A): regra de liberação e rotas do painel. */
const mocks = vi.hoisted(() => ({ getRestaurantById: vi.fn(), saveKitchenTv: vi.fn(), getKitchenTvForPanel: vi.fn(), computeSnapshotForRestaurant: vi.fn(), triggerRemoteLicenseSync: vi.fn() }));
vi.mock("./_core/env", () => ({ ENV: { platformJwtSecret: "x".repeat(40), operatorToken: "", isProduction: false } }));
vi.mock("./db/restaurants", () => ({ getRestaurantById: mocks.getRestaurantById }));
vi.mock("./db/kitchenTv", () => ({ saveKitchenTv: mocks.saveKitchenTv, getKitchenTvForPanel: mocks.getKitchenTvForPanel }));
vi.mock("./db/subscriptions", () => ({ computeSnapshotForRestaurant: mocks.computeSnapshotForRestaurant }));
vi.mock("./_core/remoteLicenseSync", () => ({ triggerRemoteLicenseSync: mocks.triggerRemoteLicenseSync }));

import { masterPanelKitchenTvRouter } from "./routers/masterPanel/kitchenTv";

const saved = (over: Partial<KitchenSettingsState> = {}): KitchenSettingsState => ({ tvAuthorized: true, isException: false, justification: null, mode: "TV", ...over });

describe("o que vale para o restaurante", () => {
  it.each([
    ["plano elegível e autorizado", { settings: saved(), planEligible: true, blocked: false }, { allowed: true, mode: "TV" }],
    ["autorizado com as duas", { settings: saved({ mode: "BOTH" }), planEligible: true, blocked: false }, { allowed: true, mode: "BOTH" }],
    ["plano elegível sem autorização", { settings: saved({ tvAuthorized: false }), planEligible: true, blocked: false }, { allowed: false, mode: "PRINT" }],
    ["plano sem cozinha e sem exceção (ex.: caiu de plano)", { settings: saved(), planEligible: false, blocked: false }, { allowed: false, mode: "PRINT" }],
    ["plano sem cozinha com exceção", { settings: saved({ isException: true }), planEligible: false, blocked: false }, { allowed: true, mode: "TV" }],
    ["assinatura bloqueada, mesmo com exceção", { settings: saved({ isException: true }), planEligible: true, blocked: true }, { allowed: false, mode: "PRINT" }],
  ])("%s", (_name, input, expected) => {
    expect(effectiveKitchenTv(input)).toEqual(expected);
  });
});

const ctx = (permissions: string[]) => ({ platformAdmin: { id: 2, email: "membro@x.com", role: "member", permissions, active: true, securityEnabled: true, systems: ["comandiva", "tecnocel"] }, req: { ip: "203.0.113.9" }, res: {} }) as unknown as TrpcContext;
const caller = masterPanelKitchenTvRouter.createCaller(ctx(["restaurantes"]));

describe("rotas do painel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRestaurantById.mockResolvedValue({ id: 41, systemKey: "comandiva", deploymentUrl: "https://loja.exemplo.test" });
    mocks.saveKitchenTv.mockResolvedValue({ ok: true, changed: true });
    mocks.triggerRemoteLicenseSync.mockResolvedValue({ triggered: true });
  });

  it("grava com o autor e só depois pede a sincronização", async () => {
    await expect(caller.update({ restaurantId: 41, authorized: true, mode: "BOTH" })).resolves.toEqual({ changed: true, synced: true });
    expect(mocks.saveKitchenTv).toHaveBeenCalledWith(expect.objectContaining({ restaurantId: 41, actor: { id: 2, label: "membro@x.com", ip: "203.0.113.9" } }));
    expect(mocks.saveKitchenTv.mock.invocationCallOrder[0]).toBeLessThan(mocks.triggerRemoteLicenseSync.mock.invocationCallOrder[0]!);
  });

  it("restaurante fora do ar: a gravação vale e a resposta diz que não foi enviada", async () => {
    mocks.triggerRemoteLicenseSync.mockResolvedValue({ triggered: false, error: "fora do ar" });
    await expect(caller.update({ restaurantId: 41, authorized: false })).resolves.toEqual({ changed: true, synced: false });
  });

  it("sem mudança não sincroniza; exceção sem justificativa é recusada", async () => {
    mocks.saveKitchenTv.mockResolvedValueOnce({ ok: true, changed: false });
    await expect(caller.update({ restaurantId: 41, authorized: true, mode: "TV" })).resolves.toEqual({ changed: false, synced: false });
    mocks.saveKitchenTv.mockResolvedValueOnce({ ok: false, reason: "justification_required" });
    await expect(caller.update({ restaurantId: 41, authorized: true, mode: "TV" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.triggerRemoteLicenseSync).not.toHaveBeenCalled();
  });

  it("modalidade com TV sem autorização, modalidade inválida, outro sistema e conta sem a área são recusados", async () => {
    await expect(caller.update({ restaurantId: 41, authorized: false, mode: "TV" } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.update({ restaurantId: 41, authorized: true, mode: "OUTRO" } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(masterPanelKitchenTvRouter.createCaller(ctx(["billing"])).update({ restaurantId: 41, authorized: true, mode: "TV" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    mocks.getRestaurantById.mockResolvedValue({ id: 40, systemKey: "tecnocel", deploymentUrl: null });
    await expect(caller.update({ restaurantId: 40, authorized: true, mode: "TV" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.saveKitchenTv).not.toHaveBeenCalled();
  });
});
