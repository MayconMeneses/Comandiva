import { eq } from "drizzle-orm";
import { restaurants } from "../../drizzle/schema";
import { getDb } from "../db/client";
import { sendTelegramMessageAsync } from "./telegramService";

/**
 * Saúde das instâncias dos restaurantes (fase A): o Master só consulta as rotas
 * públicas /readyz e /version de cada deployment. Estado em memória — nenhum
 * dado operacional do restaurante, nada de tabela nova.
 */
export type HealthStatus = "up" | "slow" | "down" | "no_url";

export type InstanceHealth = {
  restaurantId: number;
  name: string;
  /** Sistema do cliente (shared/systems.ts): a tela Saúde só mostra os sistemas que a conta enxerga. */
  systemKey: string;
  status: HealthStatus;
  responseMs: number | null;
  version: string | null;
  commit: string | null;
  lastCheckAt: number | null;
  downSince: number | null;
  consecutiveFailures: number;
  alertedDown: boolean;
  lastAlertAt: number | null;
};

export type HealthTarget = { id: number; name: string; deploymentUrl: string | null; systemKey?: string };
export type HealthDeps = {
  fetchFn: typeof fetch;
  loadTargets: () => Promise<HealthTarget[]>;
  notify: (message: string) => void;
  now: () => number;
};

export const CHECK_TIMEOUT_MS = 5000;
export const SLOW_THRESHOLD_MS = 2000;
export const CHECK_CONCURRENCY = 4;
export const CHECK_INTERVAL_MS = 5 * 60 * 1000;
export const FAILURES_BEFORE_ALERT = 2;
export const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
export const MANUAL_COOLDOWN_MS = 30 * 1000;

const state = new Map<number, InstanceHealth>();
let lastRunAt: number | null = null;
let lastManualAt = 0;
let running: Promise<void> | null = null;

// Restaurantes ativos; os sem endereço aparecem como "sem endereço".
async function loadActiveTargets(): Promise<HealthTarget[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select({ id: restaurants.id, name: restaurants.name, deploymentUrl: restaurants.deploymentUrl, systemKey: restaurants.systemKey }).from(restaurants).where(eq(restaurants.status, "active"));
}

const defaultDeps: HealthDeps = { fetchFn: (...args) => fetch(...args), loadTargets: loadActiveTargets, notify: sendTelegramMessageAsync, now: () => Date.now() };

function normalizeBase(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

type Probe = { ok: boolean; ms: number; version: string | null; commit: string | null };

async function probe(base: string, deps: HealthDeps): Promise<Probe> {
  const started = deps.now();
  const get = (path: string) => deps.fetchFn(base + path, { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS), redirect: "follow", headers: { Accept: "application/json" } });
  const [ready, version] = await Promise.allSettled([get("/readyz"), get("/version")]);
  const ms = deps.now() - started;
  const ok = ready.status === "fulfilled" && ready.value.ok;
  let versionText: string | null = null;
  let commit: string | null = null;
  if (version.status === "fulfilled" && version.value.ok) {
    try {
      const body = (await version.value.json()) as { version?: unknown; commit?: unknown };
      if (typeof body.version === "string") versionText = body.version.slice(0, 40);
      if (typeof body.commit === "string") commit = body.commit.slice(0, 12);
    } catch {
      /* corpo inesperado: segue sem versão */
    }
  }
  return { ok, ms, version: versionText, commit };
}

function blank(target: HealthTarget): InstanceHealth {
  return { restaurantId: target.id, name: target.name, systemKey: target.systemKey ?? "comandiva", status: "no_url", responseMs: null, version: null, commit: null, lastCheckAt: null, downSince: null, consecutiveFailures: 0, alertedDown: false, lastAlertAt: null };
}

async function checkOne(target: HealthTarget, deps: HealthDeps): Promise<void> {
  const entry = state.get(target.id) ?? blank(target);
  entry.name = target.name;
  entry.systemKey = target.systemKey ?? "comandiva";
  const now = deps.now();
  const base = normalizeBase(target.deploymentUrl);
  state.set(target.id, entry);
  entry.lastCheckAt = now;
  if (!base) {
    Object.assign(entry, { status: "no_url" as const, responseMs: null, version: null, commit: null, downSince: null, consecutiveFailures: 0, alertedDown: false });
    return;
  }
  const result = await probe(base, deps);
  entry.responseMs = result.ok ? result.ms : null;
  if (result.ok) {
    entry.version = result.version;
    entry.commit = result.commit;
    entry.status = result.ms > SLOW_THRESHOLD_MS ? "slow" : "up";
    const wasAlerted = entry.alertedDown;
    const outageMs = entry.downSince ? now - entry.downSince : 0;
    entry.downSince = null;
    entry.consecutiveFailures = 0;
    entry.alertedDown = false;
    if (wasAlerted) deps.notify(`✅ <b>${escapeHtml(entry.name)}</b> voltou ao ar (ficou fora por cerca de ${Math.max(1, Math.round(outageMs / 60000))} min).`);
    return;
  }
  entry.status = "down";
  entry.consecutiveFailures += 1;
  entry.downSince ??= now;
  const cooledDown = entry.lastAlertAt === null || now - entry.lastAlertAt >= ALERT_COOLDOWN_MS;
  if (entry.consecutiveFailures >= FAILURES_BEFORE_ALERT && !entry.alertedDown && cooledDown) {
    entry.alertedDown = true;
    entry.lastAlertAt = now;
    deps.notify(`🔴 <b>${escapeHtml(entry.name)}</b> está fora do ar (${entry.consecutiveFailures} verificações seguidas sem resposta do /readyz).`);
  }
}

async function runChecks(deps: HealthDeps): Promise<void> {
  const targets = await deps.loadTargets();
  const ids = new Set(targets.map(t => t.id));
  for (const id of Array.from(state.keys())) if (!ids.has(id)) state.delete(id);
  const queue = [...targets];
  const workers = Math.min(CHECK_CONCURRENCY, queue.length);
  const worker = async () => {
    for (let target = queue.shift(); target; target = queue.shift()) {
      try {
        await checkOne(target, deps);
      } catch (error) {
        console.error("[instance-health] Falha inesperada ao verificar restaurante", target.id, error);
      }
    }
  };
  await Promise.all(Array.from({ length: workers }, worker));
  lastRunAt = deps.now();
}

/** Roda uma rodada completa; chamadas simultâneas compartilham a mesma rodada. */
export function runHealthChecks(deps: HealthDeps = defaultDeps): Promise<void> {
  running ??= runChecks(deps).finally(() => {
    running = null;
  });
  return running;
}

/** Disparo manual: no máximo um a cada 30 s. Devolve segundos de espera quando recusado. */
export async function runManualHealthCheck(deps: HealthDeps = defaultDeps): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
  const now = deps.now();
  const wait = lastManualAt + MANUAL_COOLDOWN_MS - now;
  if (wait > 0) return { ok: false, retryAfterSeconds: Math.ceil(wait / 1000) };
  lastManualAt = now;
  await runHealthChecks(deps);
  return { ok: true };
}

const STATUS_ORDER: Record<HealthStatus, number> = { down: 0, slow: 1, no_url: 2, up: 3 };

export type HealthItem = Omit<InstanceHealth, "alertedDown" | "lastAlertAt" | "consecutiveFailures">;

export function getHealthSnapshot(systems?: readonly string[]): { lastRunAt: number | null; items: HealthItem[] } {
  const items = Array.from(state.values())
    .filter(item => !systems || systems.includes(item.systemKey))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name))
    .map(({ alertedDown: _a, lastAlertAt: _l, consecutiveFailures: _c, ...rest }) => rest);
  return { lastRunAt, items };
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Liga a verificação periódica (5 min). Não faz nada em teste nem se já ligada. */
export function startInstanceHealthScheduler(): void {
  if (timer || process.env.NODE_ENV === "test" || process.env.VITEST) return;
  const tick = () => void runHealthChecks().catch(error => console.error("[instance-health] Rodada falhou:", error));
  setTimeout(tick, 30_000).unref();
  timer = setInterval(tick, CHECK_INTERVAL_MS);
  timer.unref();
}

/** Só para testes. */
export function resetInstanceHealthForTests(): void {
  state.clear();
  lastRunAt = null;
  lastManualAt = 0;
  running = null;
}
