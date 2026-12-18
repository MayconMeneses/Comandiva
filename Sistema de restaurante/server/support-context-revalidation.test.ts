import { beforeEach, describe, expect, it, vi } from "vitest";

/** Fiação do createContext: sessão de suporte inativa no master vira "sem suporte" e o cookie é apagado; o modo vem do master. */
const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  verifySupportSessionToken: vi.fn(),
  getSupportSessionStatus: vi.fn(),
}));
vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest: mocks.authenticateRequest } }));
vi.mock("./_core/supportSession", () => ({
  verifySupportSessionToken: mocks.verifySupportSessionToken,
  getSupportSessionStatus: mocks.getSupportSessionStatus,
}));
vi.mock("./_core/env", () => ({ ENV: { cookieSecure: false } }));

import { createContext } from "./_core/context";

const payload = { supportSessionId: 5, restaurantName: "Teste", platformAdminEmail: "a@x.com", expiresAt: Date.now() + 60_000 };

function options() {
  const clearCookie = vi.fn();
  const opts = { req: { headers: { cookie: "support_session_id=abc" }, protocol: "https" }, res: { clearCookie } };
  return { opts: opts as never, clearCookie };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticateRequest.mockRejectedValue(new Error("sem login"));
});

describe("createContext — Modo Suporte revalidado no master", () => {
  it("sessão ativa continua valendo, com o modo informado pelo master", async () => {
    mocks.verifySupportSessionToken.mockResolvedValue(payload);
    mocks.getSupportSessionStatus.mockResolvedValue({ active: true, mode: "alteracao" });
    const { opts, clearCookie } = options();
    const ctx = await createContext(opts);
    expect(ctx.supportSession).toEqual({ ...payload, mode: "alteracao" });
    expect(clearCookie).not.toHaveBeenCalled();
    expect(mocks.getSupportSessionStatus).toHaveBeenCalledWith(5);
  });

  it("sessão em somente leitura chega ao contexto como leitura", async () => {
    mocks.verifySupportSessionToken.mockResolvedValue(payload);
    mocks.getSupportSessionStatus.mockResolvedValue({ active: true, mode: "leitura" });
    const ctx = await createContext(options().opts);
    expect(ctx.supportSession?.mode).toBe("leitura");
  });

  it("sessão encerrada no master: sem suporte e cookie apagado", async () => {
    mocks.verifySupportSessionToken.mockResolvedValue(payload);
    mocks.getSupportSessionStatus.mockResolvedValue({ active: false, mode: "leitura" });
    const { opts, clearCookie } = options();
    const ctx = await createContext(opts);
    expect(ctx.supportSession).toBeNull();
    expect(clearCookie).toHaveBeenCalledOnce();
  });

  it("sem cookie de suporte válido, nem consulta o master", async () => {
    mocks.verifySupportSessionToken.mockResolvedValue(null);
    const { opts } = options();
    const ctx = await createContext(opts);
    expect(ctx.supportSession).toBeNull();
    expect(mocks.getSupportSessionStatus).not.toHaveBeenCalled();
  });
});
