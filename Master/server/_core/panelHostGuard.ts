import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * Esconde o Painel Master do domínio público (ver docs/painel-privado.md).
 *
 * - Com PANEL_HOST definida: no host público (qualquer host diferente), tudo que
 *   é do painel responde 404 real; só o que a internet precisa continua no ar
 *   (site comercial, cadastro, sync/support/billing/public do tRPC, webhooks do
 *   Mercado Pago, healthz/readyz, robots/sitemap, assets). No PANEL_HOST o painel
 *   funciona normal, com X-Robots-Tag noindex em tudo e 404 real para rota inexistente.
 * - Sem PANEL_HOST: comportamento inalterado; só acrescenta noindex nas rotas do painel.
 *
 * O host vem de req.hostname: com TRUST_PROXY=true o Express usa X-Forwarded-Host
 * (o Caddy repassa o Host original); sem proxy confiável, usa o cabeçalho Host.
 */

const NOINDEX = "noindex, nofollow";

/** Rotas da SPA do painel (client/src/App.tsx) — fora /comercial. */
const PANEL_SPA_ROUTE = /^\/(login|painel|restaurantes(\/[^/]+)?|planos|auditoria|equipe|manutencao|saude|aparencia|seguranca|sistemas)?$/;

/** Prefixos que seguem públicos no host público (e válidos no host do painel). */
const PUBLIC_PREFIXES = ["/comercial", "/assets", "/api/webhooks/", "/api/track"];
const PUBLIC_EXACT = new Set(["/healthz", "/readyz", "/robots.txt", "/sitemap.xml", "/favicon.ico"]);
/** Namespaces do tRPC que o app do restaurante, o cadastro e os scripts chamam. */
const PUBLIC_TRPC_NAMESPACES = ["sync", "support", "billing", "public", "restaurants", "plans", "subscriptions"];

function pathOf(req: Request): string {
  const raw = (req.originalUrl || req.url).split("?")[0] ?? "/";
  return raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
}

function hasPrefix(p: string, prefix: string): boolean {
  return prefix.endsWith("/") ? p.startsWith(prefix) : p === prefix || p.startsWith(prefix + "/");
}

/** Procedures de um caminho /api/trpc/a.b,c.d (lote) — cada item é um caminho completo. */
function trpcProcedures(p: string): string[] {
  return decodeURIComponent(p.slice("/api/trpc/".length)).split(",").filter(Boolean);
}

/** true se alguma procedure do tRPC não pertence a um namespace público. */
function trpcHasPanelProcedure(p: string): boolean {
  if (p === "/api/trpc") return false;
  try {
    return trpcProcedures(p).some(proc => !PUBLIC_TRPC_NAMESPACES.includes(proc.split(".")[0] ?? ""));
  } catch {
    return true;
  }
}

function isStaticFile(p: string): boolean {
  return /\.[a-z0-9]{2,6}$/i.test(p) && !p.endsWith(".html");
}

/** O caminho é do painel (SPA ou tRPC do painel)? Usado no modo sem PANEL_HOST. */
export function isPanelPath(p: string): boolean {
  if (PUBLIC_EXACT.has(p) || PUBLIC_PREFIXES.some(x => hasPrefix(p, x))) return false;
  if (p.startsWith("/api/trpc")) return trpcHasPanelProcedure(p);
  return true;
}

function notFound(res: Response) {
  res.status(404).type("text/plain; charset=utf-8").send("Not Found");
}

export function createPanelHostGuard(panelHostRaw: string): RequestHandler {
  const panelHost = panelHostRaw.trim().toLowerCase();

  return (req: Request, res: Response, next: NextFunction) => {
    const p = pathOf(req);

    if (!panelHost) {
      if (isPanelPath(p)) res.setHeader("X-Robots-Tag", NOINDEX);
      return next();
    }

    const isPanelHost = req.hostname.toLowerCase() === panelHost;

    if (isPanelHost) {
      res.setHeader("X-Robots-Tag", NOINDEX);
      const known =
        PANEL_SPA_ROUTE.test(p) ||
        PUBLIC_EXACT.has(p) ||
        p === "/painel.webmanifest" ||
        p === "/version" ||
        p.startsWith("/api/") ||
        PUBLIC_PREFIXES.some(x => hasPrefix(p, x)) ||
        isStaticFile(p);
      if (!known) return notFound(res);
      return next();
    }

    // Host público.
    if (p === "/") return res.redirect(302, "/comercial");
    if (p === "/version") return notFound(res);
    if (p.startsWith("/api/trpc")) {
      if (trpcHasPanelProcedure(p)) return notFound(res);
      return next();
    }
    if (PUBLIC_EXACT.has(p) || PUBLIC_PREFIXES.some(x => hasPrefix(p, x)) || isStaticFile(p)) return next();
    return notFound(res);
  };
}

