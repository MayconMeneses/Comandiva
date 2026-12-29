import { describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), alert: vi.fn(), known: new Set<string>() }));
vi.mock("./db", async importOriginal => ({ ...(await importOriginal<typeof import("./db")>()), authenticateRestaurantAccount: mocks.authenticate,
  isKnownLoginIp: async (username: string, ip: string) => mocks.known.has(`${username}|${ip}`),
  rememberLoginIp: async ({ username, ip }: { username: string; ip: string }) => { mocks.known.add(`${username}|${ip}`); },
}));
vi.mock("./_core/alerts", async importOriginal => ({ ...(await importOriginal<typeof import("./_core/alerts")>()), sendOwnerAlert: mocks.alert }));
vi.mock("./_core/sdk", async importOriginal => {
  const actual = await importOriginal<typeof import("./_core/sdk")>();
  return { ...actual, sdk: { ...actual.sdk, createSessionToken: async () => "token" } };
});

const { appRouter } = await import("./routers");
const { rateLimitIp } = await import("./_core/rateLimit");

const login = (ip: string, username: string) =>
  appRouter.createCaller({ user: null, supportSession: null, req: { ip, protocol: "https", headers: {} }, res: { cookie: vi.fn() } } as unknown as TrpcContext).team.login({ username, password: "senha-qualquer" });

describe("limite de tentativas de login", () => {
  it("por usuário: 50 por hora somando todos os IPs; login certo não gasta o limite", async () => {
    mocks.authenticate.mockResolvedValue({ user: { openId: "x", name: "X", role: "staff" }, credential: { id: 1, username: "caixa" } });
    for (let n = 0; n < 60; n++) await login(`10.0.${n}.1`, "caixa");
    mocks.authenticate.mockResolvedValue(undefined);
    for (let n = 0; n < 50; n++) await expect(login(`10.1.${n}.1`, "caixa")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(login("10.2.0.1", "caixa")).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });

  it("acima do limite da conta, o endereço que já entrou nela continua; o novo não; o dono é avisado", async () => {
    mocks.alert.mockClear();
    const account = { user: { id: 1, openId: "x", name: "X", role: "admin" }, credential: { id: 1, username: "dono" } };
    mocks.authenticate.mockResolvedValue(account);
    await login("192.0.2.1", "dono");
    mocks.authenticate.mockResolvedValue(undefined);
    for (let n = 0; n < 50; n++) await expect(login(`10.3.${n}.1`, "dono")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.alert).not.toHaveBeenCalled();
    mocks.authenticate.mockResolvedValue(account);
    await expect(login("10.4.0.1", "dono")).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    await expect(login("192.0.2.1", "dono")).resolves.toMatchObject({ role: "admin" });
    expect(mocks.alert).toHaveBeenCalled();
    // O login certo acima do limite não devolve vaga para endereços novos.
    await expect(login("10.4.0.2", "dono")).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    // O endereço conhecido continua sob o limite por IP.
    mocks.authenticate.mockResolvedValue(undefined);
    for (let n = 0; n < 8; n++) await expect(login("192.0.2.1", "dono")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(login("192.0.2.1", "dono")).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });

  it("IPv6: endereços do mesmo /64 dividem o limite", async () => {
    mocks.authenticate.mockResolvedValue(undefined);
    for (let n = 1; n <= 30; n++) await expect(login(`2001:db8:1:2::${n.toString(16)}`, `usuario${n}`)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(login("2001:0db8:0001:0002:ffff::1", "outro.usuario")).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    await expect(login("2001:db8:1:3::1", "outro.usuario")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("rateLimitIp não agrupa IPv4, inclusive o mapeado em IPv6", () => {
    expect(rateLimitIp("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitIp("2001:DB8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitIp("::1")).toBe("0:0:0:0::/64");
  });
});
