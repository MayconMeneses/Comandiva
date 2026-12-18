import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getHealthSnapshot,
  resetInstanceHealthForTests,
  runHealthChecks,
  runManualHealthCheck,
  type HealthDeps,
  type HealthTarget,
} from "./_core/instanceHealth";

type Mode = "up" | "down" | "slow";
let server: Server;
let base = "";
let mode: Mode = "up";
let clock = 1_000_000;
const notify = vi.fn();
let targets: HealthTarget[] = [];

function deps(overrides: Partial<HealthDeps> = {}): HealthDeps {
  return { fetchFn: (...args) => fetch(...args), loadTargets: async () => targets, notify, now: () => clock, ...overrides };
}

beforeEach(async () => {
  mode = "up";
  clock = 1_000_000;
  notify.mockReset();
  resetInstanceHealthForTests();
  server = createServer((req, res) => {
    const reply = () => {
      if (mode === "down") {
        res.writeHead(503, { "Content-Type": "application/json" }).end('{"ok":false}');
      } else if (req.url === "/version") {
        res.writeHead(200, { "Content-Type": "application/json" }).end('{"version":"1.2.3","commit":"abcdef1234567890"}');
      } else {
        res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
      }
    };
    if (mode === "slow") setTimeout(reply, 2200);
    else reply();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  targets = [{ id: 1, name: "Bar do Zé <b>", deploymentUrl: base + "/" }];
});

afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

describe("saúde das instâncias", () => {
  it("marca no ar e guarda versão, commit curto e tempo de resposta", async () => {
    await runHealthChecks(deps());
    const [item] = getHealthSnapshot().items;
    expect(item).toMatchObject({ status: "up", version: "1.2.3", commit: "abcdef123456", downSince: null });
    expect(item.responseMs).not.toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it("marca lento quando a resposta passa de 2 s", async () => {
    mode = "slow";
    let tick = 0;
    await runHealthChecks(deps({ now: () => (tick += 2500) }));
    expect(getHealthSnapshot().items[0].status).toBe("slow");
    expect(notify).not.toHaveBeenCalled();
  });

  it("marca sem endereço quando não há deploymentUrl válido", async () => {
    targets = [{ id: 2, name: "A", deploymentUrl: null }, { id: 3, name: "B", deploymentUrl: "ftp://x" }];
    await runHealthChecks(deps());
    expect(getHealthSnapshot().items.map(i => i.status)).toEqual(["no_url", "no_url"]);
  });

  it("trata timeout como fora do ar", async () => {
    const timeoutFetch = (() => Promise.reject(new DOMException("timeout", "TimeoutError"))) as unknown as typeof fetch;
    await runHealthChecks(deps({ fetchFn: timeoutFetch }));
    expect(getHealthSnapshot().items[0].status).toBe("down");
  });

  it("alerta uma única vez após 2 falhas seguidas e avisa a volta", async () => {
    mode = "down";
    await runHealthChecks(deps());
    expect(notify).not.toHaveBeenCalled(); // 1ª falha: sem alerta
    clock += 300_000;
    await runHealthChecks(deps());
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toContain("fora do ar");
    expect(notify.mock.calls[0][0]).toContain("&lt;b&gt;"); // nome escapado
    clock += 300_000;
    await runHealthChecks(deps());
    expect(notify).toHaveBeenCalledTimes(1); // continua fora: sem repetir
    expect(getHealthSnapshot().items[0].downSince).toBe(1_000_000);
    mode = "up";
    clock += 300_000;
    await runHealthChecks(deps());
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][0]).toContain("voltou ao ar");
    expect(getHealthSnapshot().items[0].status).toBe("up");
  });

  it("respeita no máximo 1 alerta de queda por restaurante a cada 30 min", async () => {
    const run = async (m: Mode) => {
      mode = m;
      clock += 60_000;
      await runHealthChecks(deps());
    };
    await run("down");
    await run("down"); // alerta de queda
    await run("up"); // alerta de volta
    await run("down");
    await run("down"); // dentro dos 30 min: sem novo alerta de queda
    const downAlerts = notify.mock.calls.filter(c => String(c[0]).includes("fora do ar"));
    expect(downAlerts).toHaveLength(1);
  });

  it("limita o botão manual a uma vez a cada 30 s", async () => {
    expect(await runManualHealthCheck(deps())).toEqual({ ok: true });
    clock += 10_000;
    expect(await runManualHealthCheck(deps())).toEqual({ ok: false, retryAfterSeconds: 20 });
    clock += 20_000;
    expect(await runManualHealthCheck(deps())).toEqual({ ok: true });
  });

  it("limita a concorrência a 4 restaurantes simultâneos", async () => {
    targets = Array.from({ length: 10 }, (_, i) => ({ id: 10 + i, name: `R${i}`, deploymentUrl: base }));
    let active = 0;
    let peak = 0;
    const tracked = (async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 20));
      active -= 1;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await runHealthChecks(deps({ fetchFn: tracked }));
    expect(peak).toBeLessThanOrEqual(8); // 4 restaurantes x 2 rotas
    expect(peak).toBeGreaterThan(2);
    expect(getHealthSnapshot().items).toHaveLength(10);
  });
});
