import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { sql } from "drizzle-orm";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { TRPC_MAX_BATCH_SIZE } from "./trpcLimits";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { sendOwnerAlert } from "./alerts";
import { registerMercadoPagoWebhook } from "../payments/webhooks/mercadopago";
import { registerLicenseRefreshWebhook } from "./licenseRefreshWebhook";
import { ENV } from "./env";
import { getDb } from "../db/client";
import { ensureStorageReady } from "../storage";
import { configureTrustProxy } from "./trustProxy";
import { registerBodyParsers } from "./bodyLimits";
import { checkSecrets } from "./secretChecks";
import { readFileSync } from "fs";
import { join } from "path";

// Lido via fs (não import direto do JSON) pra não depender de suporte a
// import attributes no esbuild/tsc — package.json já é copiado pra
// ./package.json na imagem de produção (ver infra/Dockerfile).
const APP_VERSION = (() => {
  try {
    return (JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8")) as { version?: string }).version ?? "unknown";
  } catch {
    return "unknown";
  }
})();

process.on("uncaughtException", error => {
  console.error("[fatal] uncaughtException:", error);
  void sendOwnerAlert("Erro grave no servidor", `O servidor encontrou um erro não tratado e pode reiniciar:\n\n${error.stack ?? error.message}`, "uncaughtException").finally(() => {
    process.exit(1);
  });
});

process.on("unhandledRejection", reason => {
  console.error("[fatal] unhandledRejection:", reason);
  void sendOwnerAlert("Erro grave no servidor", `Uma operação falhou sem tratamento:\n\n${String(reason)}`, "unhandledRejection");
});

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

/**
 * A origem do storage de imagens (`ENV.s3PublicBaseUrl`) só é conhecida em
 * runtime — cada instalação aponta pro próprio MinIO/S3 — então a CSP não
 * pode hardcodar esse domínio, só descobrir a partir do env no boot. Sem
 * `img-src` cobrindo essa origem, toda imagem de produto/evento (servida de
 * lá, nunca do mesmo domínio do app) seria bloqueada pelo navegador.
 */
function buildContentSecurityPolicy(): string {
  const storageOrigin = (() => {
    if (!ENV.s3PublicBaseUrl) return null;
    try {
      return new URL(ENV.s3PublicBaseUrl).origin;
    } catch {
      return null;
    }
  })();
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // https://www.mercadopago.com: script antifraude oficial deles
    // (useMercadoPagoSecurity.ts, injetado em PlanAdmin.tsx antes de criar
    // pagamento) — sem essa origem liberada (script-src E connect-src, o
    // script faz sua própria chamada de rede), o CSP bloqueava o próprio
    // `security.js`, e sem o fingerprint do dispositivo o motor de risco do
    // Checkout Pro deles pode nunca liberar o botão de pagar — exatamente o
    // bug que esse hook existe pra evitar (ver comentário lá). Mesmo fix
    // aplicado no saas-core, onde o mesmo bug apareceu de verdade no
    // cadastro de restaurante novo.
    "script-src": ["'self'", "https://www.mercadopago.com"],
    // 'unsafe-inline' só pra style-src: o app usa `style={{...}}` em vários
    // componentes (ex.: barra de progresso de preparo) — sem isso, todo
    // estilo inline seria bloqueado. script-src continua estrito (sem
    // 'unsafe-inline', sem script externo além do Mercado Pago acima).
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
    "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
    "img-src": ["'self'", "data:", "blob:", ...(storageOrigin ? [storageOrigin] : [])],
    "connect-src": ["'self'", "https://www.mercadopago.com", "https://api.mercadopago.com", ...(storageOrigin ? [storageOrigin] : [])],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    // Reforça X-Frame-Options: DENY (frame-ancestors é a versão CSP, com
    // suporte mais granular, mas nenhum navegador removeu X-Frame-Options).
    "frame-ancestors": ["'none'"],
    "form-action": ["'self'"],
  };
  return Object.entries(directives).map(([key, values]) => `${key} ${values.join(" ")}`).join("; ");
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const secretCheck = checkSecrets({ cookieSecret: ENV.cookieSecret, supportSessionSecret: ENV.supportSessionSecret, dataEncryptionKey: ENV.dataEncryptionKey, saasCoreUrl: ENV.saasCoreUrl, isProduction: ENV.isProduction });
  for (const warning of secretCheck.warnings) console.warn(`[boot] ${warning}`);
  if (secretCheck.fatal.length) {
    console.error(
      `[fatal] ${secretCheck.fatal.join(" ")} ` +
      "Segredo ausente ou fraco compromete as sessões e as chaves de pagamento. Corrija o .env antes de iniciar.",
    );
    process.exit(1);
  }

  // Garante bucket+política de acesso público já no boot — antes só rodava
  // no primeiro upload, então um restart sem nenhum upload no meio tempo
  // deixava a política antiga valendo indefinidamente mesmo com o código já
  // corrigido. Não bloqueia o boot (storage não é obrigatório pra tudo
  // funcionar); erro fica só registrado, mesma proteção que já existia.
  void ensureStorageReady().catch(error => console.warn("[storage] Falha ao preparar o bucket no boot:", error));

  const app = express();
  const server = createServer(app);
  configureTrustProxy(app, ENV.trustProxy);
  if (ENV.isProduction && !ENV.trustProxy) {
    console.warn("[boot] TRUST_PROXY=false em produção: atrás do Caddy todos os visitantes compartilham o mesmo IP no limite de tentativas, o HSTS não é enviado e o cookie pode sair sem Secure. Defina TRUST_PROXY=true no .env.");
  }
  app.disable("x-powered-by");
  const contentSecurityPolicy = buildContentSecurityPolicy();
  // `npm run dev` (NODE_ENV=development, ver setupVite/serveStatic abaixo)
  // serve o preamble do React Fast Refresh como <script> inline — só existe
  // nesse modo, o build de produção (dist/public/index.html) não tem nenhum
  // script inline (testado manualmente: zero violação de CSP no bundle real,
  // e o próprio Fast Refresh quebra com a CSP ligada em dev). Então a CSP só
  // faz sentido fora do modo dev, senão trava o hot-reload de quem só roda
  // `npm run dev` fora do Docker pra iterar mais rápido.
  const isDevServer = process.env.NODE_ENV === "development";
  // Cabeçalhos básicos de segurança (sem depender de pacote externo)
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (!isDevServer) res.setHeader("Content-Security-Policy", contentSecurityPolicy);
    // Só envia HSTS quando a requisição já chegou como HTTPS (direto ou via
    // reverse proxy com TRUST_PROXY=true) — nunca em HTTP puro/local.
    if (req.secure) {
      res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    }
    next();
  });
  // Healthcheck simples para Docker/monitoramento — sem autenticação, sem tocar no banco.
  app.get("/healthz", (_req, res) => {
    res.status(200).json({ ok: true });
  });
  // Readiness real: confirma que o banco responde antes de dizer "pronto"
  // (diferente do /healthz, que é deliberadamente cego a isso). Timeout curto
  // pra não deixar o healthcheck do Docker travado esperando uma conexão presa.
  app.get("/readyz", async (_req, res) => {
    try {
      const db = await getDb();
      if (!db) throw new Error("Banco de dados não conectado");
      await Promise.race([
        db.execute(sql`SELECT 1`),
        new Promise((_resolve, reject) => setTimeout(() => reject(new Error("Timeout ao consultar o banco")), 2000)),
      ]);
      res.status(200).json({ ok: true });
    } catch (error) {
      console.warn("[readyz] Banco de dados indisponível:", error);
      res.status(503).json({ ok: false });
    }
  });
  // Sem autenticação, de propósito (mesmo raciocínio do /healthz) — só
  // identifica qual código está rodando, não expõe nenhum dado do restaurante.
  app.get("/version", (_req, res) => {
    res.status(200).json({ version: APP_VERSION, commit: process.env.GIT_COMMIT ?? "unknown" });
  });
  // Corpo pequeno por padrão; só os uploads de imagem (logados) aceitam o grande
  // — ver bodyLimits.ts.
  registerBodyParsers(app);
  // Webhook do Mercado Pago (confirmação automática de pagamento online) —
  // rota HTTP simples, fora do tRPC, porque quem chama é o Mercado Pago.
  registerMercadoPagoWebhook(app);
  // Idem, pro Painel Master (saas-core) pedir sincronização imediata de plano.
  registerLicenseRefreshWebhook(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      maxBatchSize: TRPC_MAX_BATCH_SIZE,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
