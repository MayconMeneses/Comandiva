import { TRPCError } from "@trpc/server";
import { getDb, type DbOrTx } from "../db/client";
import { getLocalUsageCounts, lockLicenseSingletonRow } from "../db/license";
import { fetchPlanCatalog, getLicenseSnapshot, getLicenseUsage } from "./license";

type LimitKey = "users" | "users_admin" | "users_staff" | "tables";
export type AccountRole = "admin" | "staff";

const RESOURCE_LABELS: Record<LimitKey, string> = {
  users: "contas de equipe",
  users_admin: "conta(s) de administrador",
  users_staff: "conta(s) de atendente",
  tables: "mesas",
};
const LIMIT_KEYS = Object.keys(RESOURCE_LABELS) as LimitKey[];

/** Conta de equipe responde a dois tetos: o total e o do próprio perfil (o Essencial tem 1 admin e 1 atendente). */
function keysToCheck(resourceKey: "users" | "tables", role?: AccountRole): LimitKey[] {
  return resourceKey === "users" && role ? [`users_${role}`, "users"] : [resourceKey];
}

function limitError(planName: string, resourceKey: LimitKey, limit: number, current: number) {
  return new TRPCError({
    code: "FORBIDDEN",
    message: `Seu plano atual (${planName}) permite até ${limit} ${RESOURCE_LABELS[resourceKey]}. Você já tem ${current}. Faça upgrade em "Meu plano" para adicionar mais, ou desative algum(a) existente antes.`,
  });
}

/**
 * Bloqueia CRIAR mais um recurso quando o plano atual já está no limite —
 * nunca apaga nem desativa nada existente (um downgrade pode deixar o
 * restaurante acima do limite; ele continua com tudo que já tinha, só não
 * cria mais até fazer upgrade ou reduzir por conta própria).
 *
 * Sozinha, tem uma corrida check-then-act benigna sob concorrência genuína
 * (duas requisições simultâneas no limite-1 podem ambas passar aqui) — pra
 * telas que só precisam de uma checagem informativa antes de mostrar um erro
 * amigável, isso é aceitável. Pra CRIAR de verdade, use
 * `assertWithinPlanLimitAndInsert` abaixo, que fecha essa corrida.
 */
export async function assertWithinPlanLimit(resourceKey: "users" | "tables", role?: AccountRole) {
  const [snapshot, usage] = await Promise.all([getLicenseSnapshot(), getLicenseUsage()]);
  assertRoom(snapshot, usage, keysToCheck(resourceKey, role));
}

type Usage = Partial<Record<LimitKey, number>>;

function assertRoom(snapshot: { planName: string; limits: Record<string, number | null> }, usage: Usage, keys: LimitKey[]) {
  for (const key of keys) {
    const limit = snapshot.limits[key];
    if (limit == null) continue; // sem limite configurado pro plano atual = ilimitado
    const current = usage[key] ?? 0;
    if (current >= limit) throw limitError(snapshot.planName, key, limit, current);
  }
}

/**
 * Troca de plano pedida pelo próprio restaurante: recusa se o que está em uso não cabe no plano escolhido. Vale para
 * qualquer troca, não só para baixo, porque quem está em teste contrata direto pelo checkout. Nada é apagado: a pessoa
 * escolhe o que desativar e tenta de novo. Escolher o plano atual passa (é assim que se desfaz uma troca agendada).
 */
export async function assertUsageFitsPlan(planKey: string) {
  const snapshot = await getLicenseSnapshot();
  if (planKey === snapshot.planKey) return;
  const catalog = await fetchPlanCatalog();
  const target = catalog.find(plan => plan.key === planKey);
  if (!target) throw new TRPCError({ code: "BAD_REQUEST", message: "Não foi possível conferir os limites do plano escolhido. Tente de novo em instantes." });
  const usage: Usage = await getLicenseUsage();
  const over = LIMIT_KEYS.flatMap(key => {
    const limit = target.limits[key];
    const current = usage[key] ?? 0;
    return limit != null && current > limit ? [`${current} ${RESOURCE_LABELS[key]} (o plano permite ${limit})`] : [];
  });
  if (over.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Para mudar para o plano ${target.name}, desative antes o que passa do limite: ${over.join("; ")}. Nada será apagado.` });
  }
}

/**
 * Versão sem corrida de `assertWithinPlanLimit`: checagem + inserção rodam
 * dentro da MESMA transação, serializadas por `lockLicenseSingletonRow` (ver
 * auditoria V-24). Duas chamadas concorrentes pro mesmo restaurante agora
 * disputam o lock sequencialmente — a segunda só recontа depois que a
 * primeira já commitou (ou não), então nunca as duas passam com o mesmo
 * "current" desatualizado.
 */
export async function assertWithinPlanLimitAndInsert<T>(resourceKey: "users" | "tables", insert: (tx?: DbOrTx) => Promise<T>, role?: AccountRole): Promise<T> {
  const snapshot = await getLicenseSnapshot();
  const keys = keysToCheck(resourceKey, role);
  if (keys.every(key => snapshot.limits[key] == null)) return insert(); // sem limite configurado pro plano atual = ilimitado, não precisa nem abrir transação

  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
  return db.transaction(async tx => {
    await lockLicenseSingletonRow(tx);
    assertRoom(snapshot, await getLocalUsageCounts(tx), keys);
    return insert(tx);
  });
}
