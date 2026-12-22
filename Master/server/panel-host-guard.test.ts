import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { createPanelHostGuard } from "./_core/panelHostGuard";

// App de mentira: as rotas respondem 200 com um marcador, para provar que o guard
// deixou passar (ou 404 vindo do guard) sem subir banco nem Telegram.
function buildApp(panelHost: string) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(createPanelHostGuard(panelHost));
  app.get("/version", (_req, res) => res.json({ v: 1 }));
  app.get("/healthz", (_req, res) => res.json({ ok: true }));
  app.use("/api/trpc", (req, res) => res.json({ trpc: req.url }));
  app.post("/api/webhooks/mercadopago", (_req, res) => res.sendStatus(200));
  app.get("/comercial*", (_req, res) => res.send("comercial"));
  app.get("/robots.txt", (_req, res) => res.send("robots"));
  app.use("*", (_req, res) => res.send("painel-spa"));
  return app;
}

async function serve(panelHost: string) {
  const server: Server = createServer(buildApp(panelHost));
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, host: string, method = "GET") =>
    fetch(base + path, { method, redirect: "manual", headers: { "X-Forwarded-Host": host } });
  return { server, call };
}

describe("panelHostGuard com PANEL_HOST definida", () => {
  let s: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => { s = await serve("painel.exemplo.com"); });
  afterAll(() => new Promise<void>(r => s.server.close(() => r())));
  const PUB = "mmsystem.tech";

  it.each(["/login", "/painel", "/painel.webmanifest", "/admin", "/master", "/restaurantes", "/restaurantes/3", "/planos", "/version", "/qualquer-coisa"])(
    "host público: %s responde 404 real",
    async p => {
      const r = await s.call(p, PUB);
      expect(r.status).toBe(404);
      expect(await r.text()).toBe("Not Found");
    },
  );

  it("host público: masterPanel.* (inclusive em lote) responde 404", async () => {
    expect((await s.call("/api/trpc/masterPanel.auth.login", PUB, "POST")).status).toBe(404);
    expect((await s.call("/api/trpc/sync.plans,masterPanel.dashboard.stats?batch=1", PUB)).status).toBe(404);
  });

  it("host público: o que a internet precisa continua no ar", async () => {
    for (const p of ["/comercial", "/comercial/cadastro/sucesso", "/api/trpc/sync.mySnapshot", "/api/trpc/support.redeem",
      "/api/trpc/public.signup", "/api/trpc/public.plans,public.signupStatus?batch=1", "/healthz", "/robots.txt"]) {
      expect((await s.call(p, PUB)).status, p).toBe(200);
    }
    expect((await s.call("/api/webhooks/mercadopago", PUB, "POST")).status).toBe(200);
  });

  it("host público: a raiz redireciona para /comercial", async () => {
    const r = await s.call("/", PUB);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/comercial");
  });

  it("PANEL_HOST: painel abre com noindex e rota inexistente dá 404", async () => {
    const H = "painel.exemplo.com";
    const login = await s.call("/login", H);
    expect(login.status).toBe(200);
    expect(login.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect((await s.call("/api/trpc/masterPanel.auth.login", H, "POST")).status).toBe(200);
    expect((await s.call("/version", H)).status).toBe(200);
    expect((await s.call("/painel", H)).status).toBe(200);
    expect((await s.call("/painel.webmanifest", H)).status).toBe(200);
    const nf = await s.call("/nao-existe", H);
    expect(nf.status).toBe(404);
    expect(nf.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});

describe("panelHostGuard sem PANEL_HOST (comportamento atual)", () => {
  let s: Awaited<ReturnType<typeof serve>>;
  beforeAll(async () => { s = await serve(""); });
  afterAll(() => new Promise<void>(r => s.server.close(() => r())));

  it("nada é bloqueado; só as rotas do painel ganham noindex", async () => {
    const login = await s.call("/login", "qualquer.com");
    expect(login.status).toBe(200);
    expect(login.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect((await s.call("/version", "qualquer.com")).status).toBe(200);
    expect((await s.call("/api/trpc/masterPanel.auth.login", "qualquer.com", "POST")).status).toBe(200);
    expect((await s.call("/")  ).status).toBe(200);
    const com = await s.call("/comercial", "qualquer.com");
    expect(com.status).toBe(200);
    expect(com.headers.get("x-robots-tag")).toBeNull();
  });
});

