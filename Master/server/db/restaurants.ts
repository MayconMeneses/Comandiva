import { and, count, desc, eq, or, sql } from "drizzle-orm";
import { generateApiKey, hashApiKey } from "../_core/apiKey";
import { getDb } from "./client";
import { plans, restaurants, subscriptionEvents, subscriptions, type RestaurantStatus } from "../../drizzle/schema";
import { getPlanByKey } from "./plans";
import { getSubscriptionForRestaurant, listBillingPaymentsForSubscription } from "./subscriptions";
import { listPlatformAuditLog } from "./auditLog";
import { sendEmailAsync } from "../_core/emailService";
import { buildRestaurantDeliveredMessage, sendTelegramMessageAsync } from "../_core/telegramService";
import { commercialHomeUrl } from "../_core/env";
import { applyGatewayPreapprovalAction } from "./preapprovalGateway";
import { DEFAULT_SYSTEM, type SystemKey } from "../../shared/systems";

// O teste grátis só começa a contar quando a equipe marca o restaurante como
// entregue (menu/config organizados) — nunca no momento do cadastro. Ver
// markRestaurantDelivered abaixo. Mudado de 30 pra 7 dias (pedido do dono,
// 2026-09-24).
const TRIAL_DAYS = 7;
const DELIVERY_SLA_BUSINESS_DAYS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

// Promoção de lançamento: 20% de desconto na mensalidade nos 2 primeiros
// ciclos (ver server/db/subscriptions.ts::startOrChangePlan/applyDueScheduledChanges).
// Desligar aqui (false) quando a promoção acabar — sem UI própria pra isso ainda.
export const LAUNCH_PROMO_ACTIVE = true;

/** Soma N dias úteis (pula sábado/domingo) a partir de um timestamp. Exportada só pra teste. */
export function addBusinessDays(fromMs: number, days: number): number {
  const date = new Date(fromMs);
  let added = 0;
  while (added < days) {
    date.setDate(date.getDate() + 1);
    const weekday = date.getDay(); // 0 = domingo, 6 = sábado
    if (weekday !== 0 && weekday !== 6) added += 1;
  }
  return date.getTime();
}

export type CreateRestaurantInput = {
  name: string;
  planKey: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  actor?: string;
  // false = pula o trial de 7 dias, assinatura nasce direto em "ended"
  // (bloqueada, precisa assinar de verdade pra usar) — usado pelo cadastro
  // público quando o mesmo contato já teve restaurante antes (ver
  // hasRestaurantForContact/achado da auditoria: sem isso, cancelar e
  // cadastrar de novo dava um teste grátis novo indefinidamente). Default
  // true preserva o comportamento pra criação manual (Painel Master/CLI),
  // onde um operador humano já está decidindo conscientemente.
  grantTrial?: boolean;
  // Mensalidade própria da loja (Tecnocel): substitui o preço do plano desde o cadastro.
  monthlyPriceCents?: number | null;
  // Sistema do cliente (padrão Comandiva). O plano precisa ser do mesmo sistema.
  systemKey?: SystemKey;
  // true = o teste grátis de 7 dias começa já no cadastro (loja do Tecnocel, D-86). Padrão: só na entrega.
  trialStartsNow?: boolean;
  // Endereço da instância: no Tecnocel é a instância única (TECNOCEL_URL), gravado já no cadastro.
  deploymentUrl?: string | null;
};

/**
 * Existe algum restaurante (qualquer status, inclusive cancelado/encerrado)
 * com este e-mail ou telefone de contato? Usado só pelo cadastro público
 * pra decidir se concede um novo trial — nunca bloqueia o cadastro em si,
 * só a gratuidade dos 7 dias.
 */
export async function hasRestaurantForContact(contactEmail?: string, contactPhone?: string): Promise<boolean> {
  const email = contactEmail?.trim().toLowerCase();
  const phone = contactPhone?.trim();
  if (!email && !phone) return false;

  const db = await getDb();
  if (!db) return false;
  // Filtra no banco (antes lia a tabela inteira de restaurantes a cada cadastro
  // público — custo crescente e exposto a qualquer visitante).
  const conditions = [
    email ? sql`lower(trim(${restaurants.contactEmail})) = ${email}` : undefined,
    phone ? sql`trim(${restaurants.contactPhone}) = ${phone}` : undefined,
  ].filter((condition): condition is NonNullable<typeof condition> => condition !== undefined);
  const [match] = await db.select({ id: restaurants.id }).from(restaurants).where(or(...conditions)).limit(1);
  return Boolean(match);
}

/**
 * Cria um restaurante-cliente novo + sua assinatura inicial, numa única
 * operação. Devolve a API key em texto puro — a ÚNICA vez que ela existe
 * fora do hash guardado no banco; quem chama precisa copiar/salvar
 * imediatamente (mesmo padrão de senha provisória exibida uma vez só).
 */
export async function createRestaurantWithSubscription(input: CreateRestaurantInput) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");

  const plan = await getPlanByKey(input.planKey);
  if (!plan) throw new Error(`Plano "${input.planKey}" não encontrado.`);
  const systemKey = input.systemKey ?? DEFAULT_SYSTEM;
  if (plan.systemKey !== systemKey) throw new Error(`Plano "${input.planKey}" não é do sistema ${systemKey}.`);

  const { apiKey, apiKeyHash, apiKeyPrefix } = generateApiKey();
  const now = Date.now();
  const grantTrial = input.grantTrial ?? true;

  const deliveryDueAt = addBusinessDays(now, DELIVERY_SLA_BUSINESS_DAYS);

  const restaurantResult = await db.insert(restaurants).values({
    name: input.name,
    contactName: input.contactName,
    contactEmail: input.contactEmail,
    contactPhone: input.contactPhone,
    apiKeyHash,
    apiKeyPrefix,
    systemKey,
    deploymentUrl: input.deploymentUrl ?? null,
    status: "active",
    deliveryDueAt,
    deliveredAt: null,
    // A promoção de lançamento é do Comandiva; a loja do Tecnocel paga o valor cheio (D-86).
    promoEligible: LAUNCH_PROMO_ACTIVE && systemKey === DEFAULT_SYSTEM,
    monthlyPriceCents: input.monthlyPriceCents ?? null,
    createdAt: now,
    updatedAt: now,
  });
  const restaurantId = Number(restaurantResult[0].insertId);

  // Período "zerado" de propósito (start = end = agora), menos com trialStartsNow
  // (Tecnocel: 7 dias desde já): o teste grátis de verdade só passa a contar em markRestaurantDelivered, quando a
  // configuração estiver pronta — nunca no cadastro em si. Sem trial
  // concedido (contato repetido), nasce direto em "ended": markRestaurantDelivered
  // não mexe em status != "trial", então o bloqueio (ver computeSnapshotForRestaurant)
  // já vale desde o primeiro acesso, antes mesmo da entrega.
  const initialStatus = grantTrial ? "trial" : "ended";
  const subscriptionResult = await db.insert(subscriptions).values({
    restaurantId,
    planId: plan.id,
    status: initialStatus,
    startedAt: now,
    currentPeriodStart: now,
    currentPeriodEnd: grantTrial && input.trialStartsNow ? now + TRIAL_DAYS * DAY_MS : now,
    gateway: "MANUAL",
    createdAt: now,
    updatedAt: now,
  });
  const subscriptionId = Number(subscriptionResult[0].insertId);

  await db.insert(subscriptionEvents).values({
    subscriptionId,
    eventType: grantTrial ? "created" : "created_no_trial_repeat_contact",
    afterJson: JSON.stringify({ planKey: plan.key, status: initialStatus, deliveryDueAt }),
    actor: input.actor ?? "operator:cli",
    createdAt: now,
  });

  return { restaurantId, apiKey, planKey: plan.key, status: initialStatus, deliveryDueAt };
}

/**
 * Marca a configuração do restaurante como concluída e é só NESSE momento
 * que o teste grátis de 7 dias passa a contar de verdade — regra de
 * negócio central: o cliente não pode ter o tempo de trial consumido
 * enquanto a equipe ainda está organizando cardápio/config dele.
 */
export async function markRestaurantDelivered(restaurantId: number, actor: string) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  if (!restaurant) throw new Error("Restaurante não encontrado.");
  if (restaurant.deliveredAt) throw new Error("Este restaurante já foi marcado como entregue.");

  const current = await getSubscriptionForRestaurant(restaurantId);
  if (!current) throw new Error("Restaurante sem assinatura cadastrada.");

  const now = Date.now();
  const currentPeriodEnd = now + TRIAL_DAYS * DAY_MS;

  await db.update(restaurants).set({ deliveredAt: now, updatedAt: now }).where(eq(restaurants.id, restaurantId));
  // Teste grátis só existe para quem está em "trial". Contato repetido nasce
  // "ended" e quem já pagou está "active": nesses casos a entrega não pode
  // prometer (nem devolver) uma data de fim de teste que não vale.
  const hasTrial = current.subscription.status === "trial";

  // Só reinicia o período se ainda estiver em trial — se por algum motivo já
  // foi pra um plano pago antes da entrega (não deveria acontecer no fluxo
  // normal), o ciclo de cobrança real do Mercado Pago não é mexido aqui.
  if (hasTrial) {
    await db
      .update(subscriptions)
      .set({ currentPeriodStart: now, currentPeriodEnd, updatedAt: now })
      .where(eq(subscriptions.id, current.subscription.id));
  }

  await recordSubscriptionDeliveredEvent(current.subscription.id, hasTrial ? currentPeriodEnd : null, actor);

  if (restaurant.contactEmail) {
    sendEmailAsync(restaurant.contactEmail, "restaurantReady", {
      customerName: restaurant.contactName || restaurant.name,
      restaurantName: restaurant.name,
      actionUrl: restaurant.deploymentUrl || commercialHomeUrl,
    });
  }

  sendTelegramMessageAsync(
    hasTrial
      ? buildRestaurantDeliveredMessage({ restaurantId, restaurantName: restaurant.name, trialEndsAt: currentPeriodEnd })
      : [
          "✅ <b>Ambiente entregue</b>",
          `Restaurante: <b>${restaurant.name.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</b> (#${restaurantId})`,
          "Sem teste grátis nesta conta — a assinatura não está em período de teste.",
        ].join("\n"),
  );

  return { success: true as const, trialEndsAt: hasTrial ? currentPeriodEnd : null };
}

async function recordSubscriptionDeliveredEvent(subscriptionId: number, trialEndsAt: number | null, actor: string) {
  const db = await getDb();
  if (!db) return;
  await db.insert(subscriptionEvents).values({
    subscriptionId,
    eventType: trialEndsAt != null ? "delivered_trial_started" : "delivered",
    afterJson: JSON.stringify({ trialEndsAt }),
    actor,
    createdAt: Date.now(),
  });
}

export async function getRestaurantByApiKeyHash(hash: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.apiKeyHash, hash)).limit(1);
  return restaurant;
}

export async function listRestaurants() {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(restaurants);
  // apiKeyHash nunca sai do banco pra fora — mesmo padrão de payment_gateways
  // no app principal (só um booleano/prefixo indicando que existe).
  return rows.map(({ apiKeyHash: _apiKeyHash, ...rest }) => rest);
}

export async function rotateApiKey(restaurantId: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const { apiKey, apiKeyHash, apiKeyPrefix } = generateApiKey();
  await db.update(restaurants).set({ apiKeyHash, apiKeyPrefix, updatedAt: Date.now() }).where(eq(restaurants.id, restaurantId));
  return { apiKey };
}

/** Grava uma chave já gerada (reenvio do Tecnocel: a chave nova só vale aqui depois que a instância aceitou). */
export async function setRestaurantApiKey(restaurantId: number, apiKey: string) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  await db.update(restaurants).set({ apiKeyHash: hashApiKey(apiKey), apiKeyPrefix: apiKey.slice(0, 12), updatedAt: Date.now() }).where(eq(restaurants.id, restaurantId));
}

export async function setRestaurantStatus(restaurantId: number, status: RestaurantStatus) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const now = Date.now();
  // Cancelar/suspender a conta tem de parar a cobrança no Mercado Pago ANTES
  // de gravar o status local; senão o cliente continua sendo cobrado de uma
  // conta que o painel mostra como encerrada. Se o MP recusar, o status local
  // não muda e o operador vê o erro (nada fica pela metade). Reativar a partir
  // de "suspended" retoma a cobrança pausada ("authorized"); sem isso a
  // preapproval ficava "paused" pra sempre e a cobrança nunca voltava. A partir
  // de "cancelled" não chama o MP: preapproval cancelada não volta, e o cliente
  // precisa autorizar uma nova assinatura pelo fluxo normal.
  const [currentRestaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  // Já está nesse status: não repete a chamada ao MP (a preapproval já foi tratada).
  if (currentRestaurant && currentRestaurant.status !== status) {
    const action = status === "cancelled" ? "cancel" : status === "suspended" ? "pause" : currentRestaurant.status === "suspended" ? "resume" : null;
    if (action) {
      const current = await getSubscriptionForRestaurant(restaurantId);
      const preapprovalId = current?.subscription.gatewaySubscriptionId;
      if (preapprovalId) await applyGatewayPreapprovalAction({ preapprovalId, action, unchanged: "O status do restaurante NÃO foi alterado" });
    }
  }
  // cancelledAt marca a última vez que virou "cancelled" — usado só pra
  // ocultar da lista principal do Painel Master 10 dias depois (ver
  // listRestaurantsForPanel). Reativar (voltar pra active/suspended) limpa
  // a marca, senão uma reativação e novo cancelamento futuro reaproveitaria
  // a data antiga e ocultaria cedo demais.
  await db.update(restaurants).set({ status, cancelledAt: status === "cancelled" ? now : null, updatedAt: now }).where(eq(restaurants.id, restaurantId));
  return { success: true };
}

export async function getRestaurantById(restaurantId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  return restaurant;
}

export async function setRestaurantDeploymentUrl(restaurantId: number, deploymentUrl: string | null) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  await db.update(restaurants).set({ deploymentUrl, updatedAt: Date.now() }).where(eq(restaurants.id, restaurantId));
  return { success: true };
}

export type UpdateRestaurantContactInput = {
  name?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
};

export async function updateRestaurantContact(restaurantId: number, input: UpdateRestaurantContactInput) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  await db.update(restaurants).set({ ...input, updatedAt: Date.now() }).where(eq(restaurants.id, restaurantId));
  return { success: true };
}

/** Lista pro Painel Master — cada restaurante já com plano/status de assinatura, filtrável. */
// Assinaturas com pagamento em atraso — junto com restaurants.status ===
// "suspended", forma o grupo do meio na ordenação (ativos, pagamentos
// atrasados, cancelados) pedida pelo dono do produto.
const PAYMENT_TROUBLE_SUBSCRIPTION_STATUSES = new Set(["payment_pending", "past_due", "cancel_at_period_end"]);
const HIDE_CANCELLED_AFTER_DAYS = 10;

/** Exportada só pra teste. */
export function restaurantSortPriority(restaurant: { status: RestaurantStatus }, subscription: { status: string }): number {
  if (restaurant.status === "cancelled") return 2;
  if (restaurant.status === "suspended" || PAYMENT_TROUBLE_SUBSCRIPTION_STATUSES.has(subscription.status)) return 1;
  return 0;
}

const DEFAULT_PAGE_SIZE = 25;
// Trava de segurança pra chamadas sem paginação de UI (ex.: o assistente de
// manutenção, que precisa do retrato completo) — nunca puxa a tabela
// inteira pra memória mesmo se pageSize não for informado.
const MAX_PAGE_SIZE = 1000;

export async function listRestaurantsForPanel(
  filters: { systemKey?: string; status?: RestaurantStatus; planKey?: string; includeHidden?: boolean; page?: number; pageSize?: number } = {},
) {
  const db = await getDb();
  if (!db) return { restaurants: [], total: 0 };

  const now = Date.now();
  const hiddenCutoff = now - HIDE_CANCELLED_AFTER_DAYS * DAY_MS;

  const conditions = [
    eq(restaurants.systemKey, filters.systemKey ?? "comandiva"),
    filters.status ? eq(restaurants.status, filters.status) : undefined,
    filters.planKey ? eq(plans.key, filters.planKey) : undefined,
    // Cancelados somem da lista sozinhos N dias depois — replica em SQL a
    // mesma regra que antes era filtrada em memória, pra a paginação bater
    // com a contagem total.
    filters.includeHidden ? undefined : sql`(${restaurants.status} != 'cancelled' OR ${restaurants.cancelledAt} IS NULL OR ${restaurants.cancelledAt} > ${hiddenCutoff})`,
  ].filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));
  const whereClause = conditions.length ? and(...conditions) : undefined;

  // Mesma regra de prioridade de restaurantSortPriority (ativos, depois
  // pagamento em atraso/suspenso, depois cancelados), só que em SQL — precisa
  // rodar antes do LIMIT/OFFSET pra paginação ficar correta.
  const priorityRank = sql`CASE
    WHEN ${restaurants.status} = 'cancelled' THEN 2
    WHEN ${restaurants.status} = 'suspended' OR ${subscriptions.status} IN ('payment_pending', 'past_due', 'cancel_at_period_end') THEN 1
    ELSE 0
  END`;

  const pageSize = Math.min(Math.max(filters.pageSize ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const page = Math.max(filters.page ?? 1, 1);

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({ restaurant: restaurants, subscription: subscriptions, plan: plans })
      .from(restaurants)
      .innerJoin(subscriptions, eq(subscriptions.restaurantId, restaurants.id))
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(whereClause)
      .orderBy(priorityRank, desc(restaurants.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ total: count() })
      .from(restaurants)
      .innerJoin(subscriptions, eq(subscriptions.restaurantId, restaurants.id))
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(whereClause),
  ]);

  return {
    restaurants: rows.map(({ restaurant: { apiKeyHash: _apiKeyHash, ...restaurant }, subscription, plan }) => ({ ...restaurant, subscription, plan })),
    total: Number(total),
  };
}

/** Detalhe completo pro Painel Master: Dados + Plano + Pagamentos + últimas ações de auditoria envolvendo este restaurante. */
export async function getRestaurantDetailForPanel(restaurantId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  if (!restaurant) return undefined;
  const { apiKeyHash: _apiKeyHash, ...restaurantWithoutKey } = restaurant;

  const subscription = await getSubscriptionForRestaurant(restaurantId);
  const [payments, auditEntries] = await Promise.all([
    subscription ? listBillingPaymentsForSubscription(subscription.subscription.id) : Promise.resolve([]),
    listPlatformAuditLog({ entityType: "restaurant", entityId: restaurantId, limit: 20 }),
  ]);

  return { restaurant: restaurantWithoutKey, subscription, payments, auditEntries };
}

export { hashApiKey };
