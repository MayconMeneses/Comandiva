import { and, desc, eq, gte } from "drizzle-orm";
import { getDb } from "./client";
import { billingPayments, features, planFeatures, planLimits, plans, restaurants, subscriptionEvents, subscriptions, type SubscriptionStatus } from "../../drizzle/schema";
import { createSubscriptionPreapproval, updateSubscriptionPreapproval } from "../_core/mercadoPagoBilling";
import { applyGatewayPreapprovalAction, cancelPreapprovalIdempotent } from "./preapprovalGateway";
import { ENV, commercialHomeUrl } from "../_core/env";
import { getPlanByKey } from "./plans";
import { chargedPriceCents, isAccessBlocked, isTecnocelPlan } from "./clientBilling";
import { KITCHEN_FEATURE, readKitchenSettings } from "./kitchenTv";
import { effectiveKitchenTv, type KitchenMode } from "../../shared/kitchenTv";
import { PLATFORM_NAME } from "../../shared/branding";
import { sendEmailAsync } from "../_core/emailService";
import {
  alertSystemError,
  buildSubscriptionCanceledMessage,
  buildSubscriptionPastDueGraceExpiredMessage,
  buildSubscriptionPastDueMessage,
  buildSubscriptionRecoveredMessage,
  buildSubscriptionRenewedMessage,
  sendTelegramMessageAsync,
} from "../_core/telegramService";

/** Só o necessário pra endereçar um e-mail — sem contactEmail, sem envio (nada quebra, só não manda). */
export async function getRestaurantContact(restaurantId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [row] = await db.select({ name: restaurants.name, contactName: restaurants.contactName, contactEmail: restaurants.contactEmail, deploymentUrl: restaurants.deploymentUrl }).from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  return row;
}

const ONE_MONTH_MS = 30 * 24 * 60 * 60 * 1000;
// Prazo dado ao cliente pra regularizar uma cobrança recusada antes de
// bloquear o acesso — o Mercado Pago já tenta cobrar de novo sozinho por até
// 10 dias (4 tentativas) antes de cancelar a assinatura definitivamente;
// esses 5 dias são um alerta ANTES disso, não substituem o cancelamento
// automático deles (ver markSubscriptionPastDue/enforcePastDueGracePeriod).
export const PAST_DUE_GRACE_DAYS = 5;
export const PAST_DUE_GRACE_MS = PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000;

// Promoção de lançamento: 20% de desconto na mensalidade nos 2 primeiros
// ciclos de cobrança, pra restaurantes que nasceram com
// restaurants.promoEligible (ver server/db/restaurants.ts::LAUNCH_PROMO_ACTIVE).
const LAUNCH_PROMO_DISCOUNT_RATE = 0.2;
const LAUNCH_PROMO_CYCLES = 2;

/**
 * Valor da preapproval para um plano: enquanto restam ciclos de promoção, o
 * mesmo desconto de lançamento vale também para o plano NOVO (senão trocar de
 * plano no meio da promoção cobraria o preço cheio e o cliente perderia o
 * desconto prometido). Sem ciclos restantes, preço cheio.
 */
function planAmountCents(priceCents: number, promoCyclesRemaining: number | null | undefined): number {
  return promoCyclesRemaining != null && promoCyclesRemaining > 0 ? Math.round(priceCents * (1 - LAUNCH_PROMO_DISCOUNT_RATE)) : priceCents;
}

/**
 * Início do próximo período ao rolar o ciclo. Normalmente é o fim do período
 * anterior (mantém a âncora da cobrança). Se esse fim já ficou pra trás por
 * mais de um mês (ninguém consultou a assinatura por um tempo), partir dele
 * criaria um período também já vencido e cada consulta "recuperaria" um mês
 * (descontando ciclos de promoção sem cobrança real); nesse caso o período
 * recomeça de agora.
 */
function nextPeriodStart(currentPeriodEnd: number, now: number): number {
  return now - currentPeriodEnd > ONE_MONTH_MS ? now : currentPeriodEnd;
}

/** Ausência de linha (ex.: harness de teste sem stub de `restaurants`) conta como não-elegível — preço cheio. */
async function isRestaurantPromoEligible(restaurantId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const [row] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  return row?.promoEligible ?? false;
}

export async function getSubscriptionForRestaurant(restaurantId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [row] = await db
    .select({ subscription: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(eq(subscriptions.restaurantId, restaurantId))
    .limit(1);
  return row;
}

export async function recordEvent(subscriptionId: number, eventType: string, before: unknown, after: unknown, actor?: string) {
  const db = await getDb();
  if (!db) return;
  await db.insert(subscriptionEvents).values({
    subscriptionId,
    eventType,
    beforeJson: JSON.stringify(before),
    afterJson: JSON.stringify(after),
    actor,
    createdAt: Date.now(),
  });
}

export async function assignPlan(input: { restaurantId: number; planKey: string; actor?: string }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const current = await getSubscriptionForRestaurant(input.restaurantId);
  if (!current) throw new Error("Restaurante sem assinatura cadastrada.");
  const nextPlan = await getPlanByKey(input.planKey);
  if (!nextPlan || nextPlan.systemKey !== current.plan.systemKey) throw new Error(`Plano "${input.planKey}" não encontrado.`);

  // Troca manual também limpa um downgrade agendado: senão ele sobrevivia e,
  // no fim do ciclo, desfazia a troca que o operador acabou de fazer.
  await db.update(subscriptions).set({ planId: nextPlan.id, scheduledPlanId: null, updatedAt: Date.now() }).where(eq(subscriptions.id, current.subscription.id));
  await recordEvent(current.subscription.id, "plan_changed", { planKey: current.plan.key }, { planKey: nextPlan.key }, input.actor ?? "operator:cli");
  // Sem isso, uma troca manual de plano pelo Painel Master (diferente do
  // self-service em startOrChangePlan, que já sincroniza) deixava o valor
  // cobrado de verdade no Mercado Pago preso no plano antigo pra sempre —
  // restaurante com acesso ao plano novo mas cobrança automática continuando
  // no preço errado, sem nenhum aviso (achado M3 da auditoria).
  if (current.subscription.gatewaySubscriptionId && ENV.mercadoPagoAccessToken) {
    await updateSubscriptionPreapproval({ accessToken: ENV.mercadoPagoAccessToken, preapprovalId: current.subscription.gatewaySubscriptionId, amountCents: planAmountCents(await chargedPriceCents(input.restaurantId, nextPlan.priceCents), current.subscription.promoDiscountCyclesRemaining) }).catch(error =>
      alertSystemError(
        "Falha ao atualizar valor da preapproval no Mercado Pago (troca manual de plano pelo Painel Master)",
        `Restaurante #${input.restaurantId}, assinatura #${current.subscription.id}, novo plano "${nextPlan.key}". Cobrança automática pode ter ficado no valor do plano antigo. ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        "assignPlan:updatePreapproval",
        "Cobrança de assinatura (Painel Master)",
      ),
    );
  }
  return { success: true };
}

export async function updateSubscriptionStatus(input: { restaurantId: number; status: SubscriptionStatus; actor?: string }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const current = await getSubscriptionForRestaurant(input.restaurantId);
  if (!current) throw new Error("Restaurante sem assinatura cadastrada.");

  // Cancelar/suspender (e retomar depois de suspensa) tem de ser avisado ao
  // Mercado Pago ANTES de gravar, igual setRestaurantStatus: senão o painel
  // mostra a assinatura encerrada e o cliente continua sendo cobrado (ou, na
  // reativação, a cobrança pausada nunca volta). Se o MP recusar, nada é gravado.
  // Cancelada de verdade não volta (preapproval cancelada é definitiva), então
  // "canceled" -> "active" não chama o MP.
  const gatewayId = current.subscription.gatewaySubscriptionId;
  if (gatewayId && current.subscription.status !== input.status) {
    const action = input.status === "canceled" ? "cancel" : input.status === "suspended" ? "pause" : input.status === "active" && current.subscription.status === "suspended" ? "resume" : null;
    if (action) await applyGatewayPreapprovalAction({ preapprovalId: gatewayId, action, unchanged: "O status da assinatura NÃO foi alterado" });
  }

  await db.update(subscriptions).set({ status: input.status, updatedAt: Date.now() }).where(eq(subscriptions.id, current.subscription.id));
  await recordEvent(current.subscription.id, "status_changed", { status: current.subscription.status }, { status: input.status }, input.actor ?? "operator:cli");
  return { success: true };
}

/** Histórico de cobranças da assinatura SaaS. */
export async function listBillingPaymentsForSubscription(subscriptionId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(billingPayments).where(eq(billingPayments.subscriptionId, subscriptionId)).orderBy(desc(billingPayments.createdAt));
}

// Histórico de mudanças de plano/status de UM restaurante — já era gravado
// corretamente por recordEvent() em toda mudança (self-service, webhook ou
// operador), só nunca teve leitura por restaurante exposta (só existia
// agregado, em db/dashboard.ts). Resolve restaurantId -> subscriptionId
// primeiro porque subscription_events é indexado por subscriptionId.
export async function listSubscriptionEventsForRestaurant(restaurantId: number, limit = 50) {
  const db = await getDb();
  if (!db) return [];
  const current = await getSubscriptionForRestaurant(restaurantId);
  if (!current) return [];
  return db.select().from(subscriptionEvents).where(eq(subscriptionEvents.subscriptionId, current.subscription.id)).orderBy(desc(subscriptionEvents.createdAt)).limit(limit);
}

export async function getSubscriptionByGatewaySubscriptionId(gatewaySubscriptionId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [row] = await db.select().from(subscriptions).where(eq(subscriptions.gatewaySubscriptionId, gatewaySubscriptionId)).limit(1);
  return row;
}

/** Vincula a assinatura de um restaurante a uma preapproval recém-criada no Mercado Pago. */
export async function attachMercadoPagoPreapproval(input: { restaurantId: number; preapprovalId: string; actor: string }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const current = await getSubscriptionForRestaurant(input.restaurantId);
  if (!current) throw new Error("Restaurante sem assinatura cadastrada.");
  await db.update(subscriptions).set({ gateway: "MERCADO_PAGO", gatewaySubscriptionId: input.preapprovalId, updatedAt: Date.now() }).where(eq(subscriptions.id, current.subscription.id));
  await recordEvent(current.subscription.id, "mercadopago_preapproval_created", { gateway: current.subscription.gateway }, { gateway: "MERCADO_PAGO", preapprovalId: input.preapprovalId }, input.actor);
  return { success: true };
}

const PREAPPROVAL_STATUS_TO_SUBSCRIPTION_STATUS: Record<string, SubscriptionStatus> = {
  pending: "payment_pending",
  authorized: "active",
  paused: "suspended",
  cancelled: "canceled",
};

/**
 * Aplica o estado de uma preapproval do Mercado Pago (vindo do webhook
 * `subscription_preapproval`) na assinatura correspondente — idempotente,
 * chamar de novo com o mesmo estado não gera evento duplicado no histórico.
 * Quando a preapproval vira "authorized" pela primeira vez e havia um plano
 * agendado (self-service: cliente escolheu o plano antes de pagar, ver
 * startOrChangePlan), é esse o momento — confirmado pelo Mercado Pago, não
 * pelo frontend — em que o plano de fato muda.
 */
export async function applyPreapprovalStatus(input: { preapprovalId: string; mpStatus: string; payerId?: number | null }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const subscription = await getSubscriptionByGatewaySubscriptionId(input.preapprovalId);
  if (!subscription) return { found: false as const };
  const nextStatus = PREAPPROVAL_STATUS_TO_SUBSCRIPTION_STATUS[input.mpStatus];
  if (!nextStatus) return { found: true as const, applied: false as const };
  const activating = nextStatus === "active" && subscription.status !== "active" && subscription.scheduledPlanId;
  if (subscription.status === nextStatus && !activating) return { found: true as const, applied: false as const };

  // Cliente que cancelou pelo self-service: a cobrança foi PAUSADA no MP na hora
  // (scheduleCancellation) e o webhook "paused" que volta daí não pode trocar o
  // status local para "suspended" (nem um "cancelled" encerrar o acesso) antes
  // do fim do período já pago. Quem finaliza é applyDueScheduledChanges.
  if (subscription.status === "cancel_at_period_end" && (nextStatus === "suspended" || nextStatus === "canceled")) return { found: true as const, applied: false as const };
  // Loja do Tecnocel (D-86): checkout aberto no teste e ainda não autorizado não tira o teste. Ela segue em "trial" até
  // o fim dos 7 dias (a reconciliação a encerra) ou até o Mercado Pago autorizar. O Comandiva segue como sempre.
  if (nextStatus === "payment_pending" && subscription.status === "trial" && (await isTecnocelPlan(subscription.planId))) return { found: true as const, applied: false as const };

  const wasPastDue = subscription.status === "past_due";
  const updates: Partial<typeof subscriptions.$inferInsert> = { status: nextStatus, gatewayCustomerId: input.payerId != null ? String(input.payerId) : subscription.gatewayCustomerId, updatedAt: Date.now() };
  if (activating) {
    updates.planId = subscription.scheduledPlanId!;
    updates.scheduledPlanId = null;
  }
  // Sai de past_due sempre que o Mercado Pago confirma a preapproval como
  // "authorized" de novo — é o sinal mais confiável de recuperação (mais
  // confiável que o webhook de cobrança individual, cujo status "processed"
  // é ambíguo entre sucesso e falha definitiva, ver markSubscriptionPastDue).
  if (wasPastDue && nextStatus === "active") updates.pastDueSince = null;
  // Ativação vinda de um estado sem cobrança em dia (trial, ended, canceled,
  // payment_pending, suspended...): o período pago começa AGORA, senão ficava o
  // currentPeriodEnd antigo (já vencido) e a assinatura recém-paga seria
  // rebaixada/rolada na primeira consulta. Exceções: past_due -> active só
  // regulariza o mês corrente, e cancel_at_period_end -> active (desfazer o
  // cancelamento, ou corrida com o webhook) segue no mesmo ciclo já pago; em
  // ambos a data de cobrança não muda.
  if (nextStatus === "active" && subscription.status !== "active" && !wasPastDue && subscription.status !== "cancel_at_period_end") {
    const activatedAt = Date.now();
    updates.currentPeriodStart = activatedAt;
    updates.currentPeriodEnd = activatedAt + ONE_MONTH_MS;
  }
  await db.update(subscriptions).set(updates).where(eq(subscriptions.id, subscription.id));
  await recordEvent(subscription.id, activating ? "plan_activated_from_payment" : "mercadopago_status_changed", { status: subscription.status, planId: subscription.planId }, { status: nextStatus, mpStatus: input.mpStatus, planId: updates.planId ?? subscription.planId }, "mercadopago:webhook");

  const contact = await getRestaurantContact(subscription.restaurantId);
  const restaurantName = contact?.name ?? `#${subscription.restaurantId}`;
  if (wasPastDue && nextStatus === "active") {
    sendTelegramMessageAsync(buildSubscriptionRecoveredMessage({ restaurantId: subscription.restaurantId, restaurantName }));
    if (contact?.contactEmail) {
      const [plan] = await db.select().from(plans).where(eq(plans.id, updates.planId ?? subscription.planId)).limit(1);
      sendEmailAsync(contact.contactEmail, "paymentRecovered", { customerName: contact.contactName || contact.name, restaurantName, amountCents: plan ? await chargedPriceCents(subscription.restaurantId, plan.priceCents) : 0, actionUrl: contact.deploymentUrl || commercialHomeUrl });
    }
  } else if (nextStatus === "canceled" && subscription.status !== "canceled") {
    sendTelegramMessageAsync(buildSubscriptionCanceledMessage({ restaurantId: subscription.restaurantId, restaurantName }));
  }
  return { found: true as const, applied: true as const, restaurantId: subscription.restaurantId };
}

/**
 * Uma cobrança recorrente falhou e o Mercado Pago está tentando de novo
 * automaticamente ("recycling", status inequívoco — diferente de
 * "processed", que pode significar sucesso OU falha definitiva depois de 4
 * tentativas, ver comentário em recordBillingPayment). Marca a assinatura
 * como past_due SEM adiantar currentPeriodEnd (diferente do fluxo normal em
 * applyDueScheduledChanges) — o cliente não pode ganhar acesso de graça só
 * porque o cartão recusou. Idempotente: chamar de novo enquanto já está
 * past_due não reinicia a contagem dos 5 dias de prazo.
 */
export async function markSubscriptionPastDue(subscriptionId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const [subscription] = await db.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId)).limit(1);
  if (!subscription || subscription.status !== "active") return;
  const now = Date.now();
  await db.update(subscriptions).set({ status: "past_due", pastDueSince: now, updatedAt: now }).where(eq(subscriptions.id, subscriptionId));
  await recordEvent(subscriptionId, "payment_recycling", { status: "active" }, { status: "past_due" }, "mercadopago:webhook");
  const contact = await getRestaurantContact(subscription.restaurantId);
  sendTelegramMessageAsync(buildSubscriptionPastDueMessage({ restaurantId: subscription.restaurantId, restaurantName: contact?.name ?? `#${subscription.restaurantId}` }));
  if (contact?.contactEmail) {
    const [plan] = await db.select().from(plans).where(eq(plans.id, subscription.planId)).limit(1);
    sendEmailAsync(contact.contactEmail, "paymentOverdue", {
      customerName: contact.contactName || contact.name,
      restaurantName: contact.name,
      planName: plan?.name ?? "",
      amountCents: plan ? await chargedPriceCents(subscription.restaurantId, plan.priceCents) : 0,
      dueDate: now,
      graceDays: PAST_DUE_GRACE_DAYS,
      actionUrl: contact.deploymentUrl || commercialHomeUrl,
    });
  }
}

/**
 * Roda em todo computeSnapshotForRestaurant (abaixo) — se passou do prazo de
 * 5 dias em past_due, bloqueia o acesso (reaproveita o mesmo mecanismo de
 * "trial vencido sem pagamento": zera as features no snapshot) e avisa uma
 * única vez (checa o histórico de eventos antes de mandar de novo, mesmo
 * raciocínio de markWebhookEventOnce — sem coluna nova só pra isso).
 */
export async function isPastDueGraceExpired(subscription: { id: number; status: SubscriptionStatus; pastDueSince: number | null; restaurantId: number }): Promise<boolean> {
  if (subscription.status !== "past_due" || !subscription.pastDueSince) return false;
  const expired = Date.now() - subscription.pastDueSince > PAST_DUE_GRACE_MS;
  if (!expired) return false;

  const db = await getDb();
  if (!db) return true;
  const [existingNotification] = await db
    .select({ id: subscriptionEvents.id })
    .from(subscriptionEvents)
    .where(and(eq(subscriptionEvents.subscriptionId, subscription.id), eq(subscriptionEvents.eventType, "past_due_grace_expired"), gte(subscriptionEvents.createdAt, subscription.pastDueSince!)))
    .limit(1);
  const alreadyNotifiedThisEpisode = Boolean(existingNotification);
  if (!alreadyNotifiedThisEpisode) {
    await recordEvent(subscription.id, "past_due_grace_expired", { status: "past_due" }, { status: "past_due", blocked: true }, "system:reconciliation");
    const contact = await getRestaurantContact(subscription.restaurantId);
    sendTelegramMessageAsync(buildSubscriptionPastDueGraceExpiredMessage({ restaurantId: subscription.restaurantId, restaurantName: contact?.name ?? `#${subscription.restaurantId}` }));
    if (contact?.contactEmail) {
      sendEmailAsync(contact.contactEmail, "subscriptionAccessSuspended", {
        customerName: contact.contactName || contact.name,
        restaurantName: contact.name,
        graceDaysUsed: PAST_DUE_GRACE_DAYS,
        actionUrl: contact.deploymentUrl || commercialHomeUrl,
      });
    }
  }
  return true;
}

/**
 * Avisa (Telegram + e-mail do cliente) que uma renovação mensal foi
 * confirmada — chamado pelo webhook só quando a assinatura JÁ estava
 * "active" antes (evita notificar a primeira ativação, que já tem seu
 * próprio e-mail de boas-vindas em confirmSignupPaymentAndCreateRestaurant).
 */
export async function notifySubscriptionRenewed(subscriptionId: number, amountCents: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const [subscription] = await db.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId)).limit(1);
  if (!subscription) return;
  const contact = await getRestaurantContact(subscription.restaurantId);
  const restaurantName = contact?.name ?? `#${subscription.restaurantId}`;
  sendTelegramMessageAsync(buildSubscriptionRenewedMessage({ restaurantId: subscription.restaurantId, restaurantName, amountCents }));
  if (contact?.contactEmail) {
    const [plan] = await db.select().from(plans).where(eq(plans.id, subscription.planId)).limit(1);
    sendEmailAsync(contact.contactEmail, "subscriptionRenewed", {
      customerName: contact.contactName || contact.name,
      restaurantName,
      planName: plan?.name ?? "",
      amountCents,
      renewalDate: Date.now(),
      nextBillingDate: subscription.currentPeriodEnd,
      actionUrl: contact.deploymentUrl || commercialHomeUrl,
    });
  }
}

/**
 * Roda a cada vez que o ciclo atual pode ter vencido — aplica downgrade
 * agendado ou finaliza cancelamento agendado. Chamada tanto no polling
 * periódico de cada deployment (computeSnapshotForRestaurant, abaixo) quanto
 * assim que um pagamento real de renovação chega pelo webhook — nenhum
 * worker/cron novo precisou ser criado pra isso. Idempotente: se nada está
 * agendado ou o ciclo ainda não venceu, não faz nada.
 */
export async function applyDueScheduledChanges(subscriptionId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const [subscription] = await db.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId)).limit(1);
  if (!subscription || Date.now() < subscription.currentPeriodEnd) return;
  const now = Date.now();

  if (subscription.status === "cancel_at_period_end") {
    await db.update(subscriptions).set({ status: "canceled", canceledAt: now, updatedAt: now }).where(eq(subscriptions.id, subscription.id));
    await recordEvent(subscription.id, "cancellation_finalized", { status: subscription.status }, { status: "canceled" }, "system:reconciliation");
    if (subscription.gatewaySubscriptionId && ENV.mercadoPagoAccessToken) {
      // Idempotente: o cliente já cancelou no MP na hora (scheduleCancellation);
      // se já está cancelada lá, não repete o PUT nem alerta à toa.
      await cancelPreapprovalIdempotent(subscription.gatewaySubscriptionId).catch(error =>
        alertSystemError(
          "Falha ao cancelar preapproval no Mercado Pago",
          `Restaurante #${subscription.restaurantId}, assinatura #${subscription.id}. ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
          "applyDueScheduledChanges:cancelPreapproval",
          "Cobrança de assinatura (reconciliação)",
        ),
      );
    }
    const contact = await getRestaurantContact(subscription.restaurantId);
    if (contact?.contactEmail) {
      sendEmailAsync(contact.contactEmail, "subscriptionCancelEffective", {
        customerName: contact.contactName || contact.name,
        restaurantName: contact.name,
        actionUrl: commercialHomeUrl,
      });
    }
    return;
  }

  // Trial vencido — sem isso, o restaurante ficava com acesso completo
  // indefinidamente após os 7 dias grátis, porque nada mais reavaliava esse
  // estado (ver auditoria que motivou esta mudança). Reaproveita 'ended',
  // valor do enum que antes nunca era atribuído por nenhum código —
  // computeSnapshotForRestaurant abaixo zera as features quando vê esse
  // status, bloqueando o acesso até o dono assinar de verdade (billing/login
  // continuam liberados, porque não passam por nenhum feature-gate).
  //
  // Checa `status === "trial"` sozinho, SEM olhar scheduledPlanId (achado
  // M2 da auditoria) — antes, um checkout iniciado mas nunca confirmado pelo
  // Mercado Pago (scheduledPlanId setado, status ainda "trial") caía no
  // branch de scheduledPlanId logo abaixo, que promove o plano pago sem
  // exigir confirmação de pagamento nenhuma: um mês inteiro de graça. Se o
  // status ainda é "trial", o Mercado Pago nunca confirmou nada — não importa
  // se existe um scheduledPlanId pendente, o acesso deve ser bloqueado do
  // mesmo jeito. Uma confirmação tardia continua funcionando normalmente:
  // applyPreapprovalStatus (chamada direto pelo webhook, não daqui) ativa o
  // plano assim que o Mercado Pago confirmar, seja qual for o status atual.
  if (subscription.status === "trial") {
    if (ENV.internalDemoRestaurantIds.includes(subscription.restaurantId)) {
      // Restaurante de uso interno/demonstração (ver ENV.internalDemoRestaurantIds)
      // — em vez de bloquear, renova o período de 30 dias a partir de agora.
      // Continua em 'trial', então o aviso "faltam N dias" (TrialEndingBanner)
      // segue aparecendo com a data sempre fresca, mas o bloqueio total
      // (TrialEndedBlock) nunca é acionado pra esses restaurantes.
      await db.update(subscriptions).set({ currentPeriodStart: now, currentPeriodEnd: now + ONE_MONTH_MS, updatedAt: now }).where(eq(subscriptions.id, subscription.id));
      await recordEvent(subscription.id, "trial_renewed_internal_demo", { currentPeriodEnd: subscription.currentPeriodEnd }, { currentPeriodEnd: now + ONE_MONTH_MS }, "system:reconciliation");
      return;
    }
    await db.update(subscriptions).set({ status: "ended", updatedAt: now }).where(eq(subscriptions.id, subscription.id));
    await recordEvent(subscription.id, "trial_ended", { status: "trial" }, { status: "ended" }, "system:reconciliation");
    return;
  }

  if (subscription.scheduledPlanId) {
    const newPeriodStart = nextPeriodStart(subscription.currentPeriodEnd, now);
    const newPeriodEnd = newPeriodStart + ONE_MONTH_MS;
    const targetPlanId = subscription.scheduledPlanId;
    await db.update(subscriptions).set({ planId: targetPlanId, scheduledPlanId: null, currentPeriodStart: newPeriodStart, currentPeriodEnd: newPeriodEnd, updatedAt: now }).where(eq(subscriptions.id, subscription.id));
    await recordEvent(subscription.id, "downgrade_applied", { planId: subscription.planId }, { planId: targetPlanId }, "system:reconciliation");
    if (subscription.gatewaySubscriptionId && ENV.mercadoPagoAccessToken) {
      const [targetPlan] = await db.select().from(plans).where(eq(plans.id, targetPlanId)).limit(1);
      if (targetPlan) {
        await updateSubscriptionPreapproval({ accessToken: ENV.mercadoPagoAccessToken, preapprovalId: subscription.gatewaySubscriptionId, amountCents: planAmountCents(await chargedPriceCents(subscription.restaurantId, targetPlan.priceCents), subscription.promoDiscountCyclesRemaining) }).catch(error =>
          alertSystemError(
            "Falha ao atualizar valor da preapproval no Mercado Pago (downgrade agendado aplicado)",
            `Restaurante #${subscription.restaurantId}, assinatura #${subscription.id}, novo plano #${targetPlanId}. ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
            "applyDueScheduledChanges:downgradePreapproval",
            "Cobrança de assinatura (reconciliação)",
          ),
        );
      }
    }
    return;
  }

  // Nada agendado — só rola o período pra frente. A data exata de cobrança
  // de verdade é sempre do Mercado Pago; isto é uma aproximação (30 dias) só
  // pra saber quando reavaliar de novo, nunca usada pra cobrar ninguém.
  if (subscription.status === "active") {
    const newPeriodStart = nextPeriodStart(subscription.currentPeriodEnd, now);
    const updates: Partial<typeof subscriptions.$inferInsert> = { currentPeriodStart: newPeriodStart, currentPeriodEnd: newPeriodStart + ONE_MONTH_MS, updatedAt: now };

    // Cada ciclo que rola é uma renovação cobrada — decrementa a promoção de
    // lançamento e, ao esgotar, volta o valor da preapproval pro preço cheio
    // do plano atual (nunca inventamos cobrança proporcional aqui, só
    // atualizamos o valor da PRÓXIMA cobrança, mesmo raciocínio de upgrade).
    if (subscription.promoDiscountCyclesRemaining != null) {
      const remaining = subscription.promoDiscountCyclesRemaining - 1;
      if (remaining <= 0) {
        updates.promoDiscountCyclesRemaining = null;
        if (subscription.gatewaySubscriptionId && ENV.mercadoPagoAccessToken) {
          const [currentPlan] = await db.select().from(plans).where(eq(plans.id, subscription.planId)).limit(1);
          if (currentPlan) {
            await updateSubscriptionPreapproval({ accessToken: ENV.mercadoPagoAccessToken, preapprovalId: subscription.gatewaySubscriptionId, amountCents: await chargedPriceCents(subscription.restaurantId, currentPlan.priceCents) }).catch(error =>
              alertSystemError(
                "Falha ao restaurar preço cheio após fim da promoção de lançamento",
                `Restaurante #${subscription.restaurantId}, assinatura #${subscription.id}. ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
                "applyDueScheduledChanges:restoreFullPrice",
                "Cobrança de assinatura (reconciliação)",
              ),
            );
          }
        }
      } else {
        updates.promoDiscountCyclesRemaining = remaining;
      }
    }

    await db.update(subscriptions).set(updates).where(eq(subscriptions.id, subscription.id));
  }
}

/**
 * Ponto de entrada único do self-service (ver saas-core/server/routers/billing.ts):
 * o restaurante escolhe um plano, este decide sozinho se é primeira
 * assinatura (checkout novo), upgrade (libera na hora, valor novo só na
 * próxima cobrança — Mercado Pago não tem cobrança proporcional pra
 * preapproval, então nenhuma é inventada aqui) ou downgrade (agendado pro
 * fim do ciclo atual, dados/acesso do plano atual preservados até lá).
 */
export async function startOrChangePlan(input: { restaurantId: number; planKey: string; payerEmail: string; backUrl: string; actor: string; deviceId?: string }): Promise<{ checkoutUrl: string } | { scheduled: true; effectiveAt: number; planKey: string } | { applied: true }> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const current = await getSubscriptionForRestaurant(input.restaurantId);
  if (!current) throw new Error("Restaurante sem assinatura cadastrada.");
  const targetPlan = await getPlanByKey(input.planKey);
  // Plano de outro sistema conta como inexistente: a instância só troca para um plano do próprio sistema.
  if (!targetPlan || targetPlan.systemKey !== current.plan.systemKey) throw new Error(`Plano "${input.planKey}" não encontrado.`);
  if (!ENV.mercadoPagoAccessToken) throw new Error("Cobrança automática não está configurada.");

  const hasGoodStandingSubscription = current.subscription.status === "active" && Boolean(current.subscription.gatewaySubscriptionId);
  // O Tecnocel tem um plano só: "assinar o plano atual" fora de dia (teste, teste vencido, cancelada...) é o próprio
  // pagamento da mensalidade e segue para o checkout abaixo. No Comandiva, escolher o plano atual continua sem efeito.
  const tecnocelPaying = targetPlan.systemKey === "tecnocel" && !hasGoodStandingSubscription;
  // Mensalidade zero (D-88): não há o que pagar, e o Mercado Pago não aceita cobrança de R$ 0.
  if (tecnocelPaying && (await chargedPriceCents(input.restaurantId, targetPlan.priceCents)) === 0) throw new Error("Esta loja está sem cobrança: não há mensalidade a pagar.");

  if (targetPlan.id === current.plan.id && !tecnocelPaying) {
    if (current.subscription.scheduledPlanId) {
      await db.update(subscriptions).set({ scheduledPlanId: null, updatedAt: Date.now() }).where(eq(subscriptions.id, current.subscription.id));
      await recordEvent(current.subscription.id, "downgrade_cancelled", { scheduledPlanId: current.subscription.scheduledPlanId }, { scheduledPlanId: null }, input.actor);
    }
    return { applied: true };
  }

  if (!hasGoodStandingSubscription) {
    // Primeira assinatura de verdade (ou recuperando de um estado ruim) — cria
    // a preapproval; o plano só muda quando o Mercado Pago confirmar via
    // webhook (applyPreapprovalStatus acima), nunca antes.
    // Já existe preapproval (checkout abandonado, vencida, cancelada...): cancela
    // a antiga ANTES de criar a nova, senão o cliente poderia autorizar as duas
    // e ser cobrado em duplicidade. Se o cancelamento falhar, não cria a nova.
    if (current.subscription.gatewaySubscriptionId) {
      await applyGatewayPreapprovalAction({
        preapprovalId: current.subscription.gatewaySubscriptionId,
        action: "cancel",
        unchanged: "A mudança de plano NÃO foi iniciada",
        retryHint: "tente de novo em instantes ou fale com o suporte",
      });
    }
    const promoEligible = await isRestaurantPromoEligible(input.restaurantId);
    const basePriceCents = await chargedPriceCents(input.restaurantId, targetPlan.priceCents);
    const amountCents = promoEligible ? Math.round(basePriceCents * (1 - LAUNCH_PROMO_DISCOUNT_RATE)) : basePriceCents;
    const preapproval = await createSubscriptionPreapproval({
      accessToken: ENV.mercadoPagoAccessToken,
      reason: `Assinatura ${PLATFORM_NAME} — plano ${targetPlan.name}`,
      externalReference: `restaurant:${input.restaurantId}`,
      payerEmail: input.payerEmail,
      backUrl: input.backUrl,
      amountCents,
      deviceId: input.deviceId,
    });
    await db
      .update(subscriptions)
      .set({
        gateway: "MERCADO_PAGO",
        gatewaySubscriptionId: preapproval.id,
        scheduledPlanId: targetPlan.id,
        promoDiscountCyclesRemaining: promoEligible ? LAUNCH_PROMO_CYCLES : null,
        updatedAt: Date.now(),
      })
      .where(eq(subscriptions.id, current.subscription.id));
    await recordEvent(
      current.subscription.id,
      "checkout_started",
      { planKey: current.plan.key },
      { scheduledPlanKey: targetPlan.key, preapprovalId: preapproval.id, amountCents, promoApplied: promoEligible },
      input.actor,
    );
    return { checkoutUrl: preapproval.initPoint };
  }

  if (targetPlan.position > current.plan.position) {
    await updateSubscriptionPreapproval({ accessToken: ENV.mercadoPagoAccessToken, preapprovalId: current.subscription.gatewaySubscriptionId!, amountCents: planAmountCents(await chargedPriceCents(input.restaurantId, targetPlan.priceCents), current.subscription.promoDiscountCyclesRemaining) });
    await db.update(subscriptions).set({ planId: targetPlan.id, scheduledPlanId: null, updatedAt: Date.now() }).where(eq(subscriptions.id, current.subscription.id));
    await recordEvent(current.subscription.id, "plan_upgraded", { planKey: current.plan.key }, { planKey: targetPlan.key }, input.actor);
    const contact = await getRestaurantContact(input.restaurantId);
    if (contact?.contactEmail) {
      sendEmailAsync(contact.contactEmail, "subscriptionUpgraded", {
        customerName: contact.contactName || contact.name,
        restaurantName: contact.name,
        previousPlanName: current.plan.name,
        newPlanName: targetPlan.name,
        actionUrl: contact.deploymentUrl || commercialHomeUrl,
      });
    }
    return { applied: true };
  }

  await db.update(subscriptions).set({ scheduledPlanId: targetPlan.id, updatedAt: Date.now() }).where(eq(subscriptions.id, current.subscription.id));
  await recordEvent(current.subscription.id, "downgrade_scheduled", { planKey: current.plan.key }, { scheduledPlanKey: targetPlan.key, effectiveAt: current.subscription.currentPeriodEnd }, input.actor);
  const downgradeContact = await getRestaurantContact(input.restaurantId);
  if (downgradeContact?.contactEmail) {
    sendEmailAsync(downgradeContact.contactEmail, "subscriptionDowngraded", {
      customerName: downgradeContact.contactName || downgradeContact.name,
      restaurantName: downgradeContact.name,
      previousPlanName: current.plan.name,
      newPlanName: targetPlan.name,
      effectiveDate: current.subscription.currentPeriodEnd,
      actionUrl: downgradeContact.deploymentUrl || commercialHomeUrl,
    });
  }
  return { scheduled: true, effectiveAt: current.subscription.currentPeriodEnd, planKey: targetPlan.key };
}

/** Cancelamento self-service — agendado pro fim do ciclo pago atual, nunca imediato (o cliente já pagou por esse período). */
export async function scheduleCancellation(input: { restaurantId: number; reason?: string; actor: string }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const current = await getSubscriptionForRestaurant(input.restaurantId);
  if (!current) throw new Error("Restaurante sem assinatura cadastrada.");
  if (current.subscription.status === "canceled" || current.subscription.status === "cancel_at_period_end") return { effectiveAt: current.subscription.currentPeriodEnd };
  // PAUSA a cobrança no MP NA HORA pra não haver nova cobrança; o acesso local
  // segue até o fim do período já pago (status cancel_at_period_end). Pausa, e
  // não cancela, porque preapproval cancelada é definitiva e quebraria o
  // "desfazer cancelamento"; o cancelamento de verdade é feito no fim do período
  // (applyDueScheduledChanges). Se o MP recusar, o cancelamento NÃO é gravado
  // (senão o cliente acharia que cancelou e seria cobrado).
  if (current.subscription.gatewaySubscriptionId) {
    await applyGatewayPreapprovalAction({
      preapprovalId: current.subscription.gatewaySubscriptionId,
      action: "pause",
      unchanged: "Seu cancelamento NÃO foi registrado",
      retryHint: "tente de novo em instantes ou fale com o suporte",
    });
  }
  await db.update(subscriptions).set({ status: "cancel_at_period_end", cancelReason: input.reason ?? null, scheduledPlanId: null, updatedAt: Date.now() }).where(eq(subscriptions.id, current.subscription.id));
  await recordEvent(current.subscription.id, "cancellation_scheduled", { status: current.subscription.status }, { status: "cancel_at_period_end", effectiveAt: current.subscription.currentPeriodEnd }, input.actor);
  const contact = await getRestaurantContact(input.restaurantId);
  if (contact?.contactEmail) {
    sendEmailAsync(contact.contactEmail, "subscriptionCancelRequested", {
      customerName: contact.contactName || contact.name,
      restaurantName: contact.name,
      accessUntil: current.subscription.currentPeriodEnd,
      actionUrl: contact.deploymentUrl || commercialHomeUrl,
    });
  }
  return { effectiveAt: current.subscription.currentPeriodEnd };
}

/** Desfaz um cancelamento agendado que ainda não se efetivou — não existe "reativar" depois que já cancelou de verdade (precisa assinar de novo). */
export async function reactivateScheduledCancellation(input: { restaurantId: number; actor: string }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const current = await getSubscriptionForRestaurant(input.restaurantId);
  if (!current) throw new Error("Restaurante sem assinatura cadastrada.");
  if (current.subscription.status !== "cancel_at_period_end") throw new Error("Não há cancelamento agendado para desfazer.");
  // A cobrança foi pausada no MP ao agendar o cancelamento; desfazer exige
  // retomá-la ("authorized"). Se o MP recusar, nada é gravado.
  if (current.subscription.gatewaySubscriptionId) {
    await applyGatewayPreapprovalAction({
      preapprovalId: current.subscription.gatewaySubscriptionId,
      action: "resume",
      unchanged: "O cancelamento agendado continua valendo",
      retryHint: "tente de novo em instantes ou fale com o suporte",
    });
  }
  await db.update(subscriptions).set({ status: "active", cancelReason: null, updatedAt: Date.now() }).where(eq(subscriptions.id, current.subscription.id));
  await recordEvent(current.subscription.id, "cancellation_undone", { status: "cancel_at_period_end" }, { status: "active" }, input.actor);
  return { success: true };
}

/**
 * Registra uma cobrança individual (o webhook `subscription_authorized_payment`
 * só avisa o id — o valor/estado sempre vêm de reconsultar o Mercado Pago,
 * nunca do corpo do webhook). Idempotente via billing_payments.gatewayPaymentId.
 */
export async function recordBillingPayment(input: { preapprovalId: string; gatewayPaymentId: string; amountCents: number | null; mpStatus: string; paymentStatus?: string | null }) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const subscription = await getSubscriptionByGatewaySubscriptionId(input.preapprovalId);
  if (!subscription) return { found: false as const };
  // "processed" do authorized_payment é ambíguo (sucesso OU falha definitiva); a verdade é o
  // status do pagamento real: approved -> paid; rejected/cancelled ou recycling -> failed; resto -> pending.
  const status: "paid" | "failed" | "pending" =
    input.paymentStatus === "approved" ? "paid"
    : input.paymentStatus === "rejected" || input.paymentStatus === "cancelled" || input.mpStatus === "recycling" ? "failed"
    : "pending";
  const [existing] = await db.select().from(billingPayments).where(eq(billingPayments.gatewayPaymentId, input.gatewayPaymentId)).limit(1);
  if (existing) {
    // Notificação posterior do mesmo id com desfecho definitivo atualiza a linha (pending/failed -> paid/failed).
    if (status !== "pending" && existing.status !== status && existing.status !== "paid" && existing.status !== "refunded") {
      await db.update(billingPayments).set({ status, paidAt: status === "paid" ? Date.now() : null }).where(eq(billingPayments.id, existing.id));
    }
    return { found: true as const, duplicate: true as const };
  }
  await db.insert(billingPayments).values({
    subscriptionId: subscription.id,
    gateway: "mercadopago",
    gatewayPaymentId: input.gatewayPaymentId,
    amountCents: input.amountCents ?? 0,
    status,
    paidAt: status === "paid" ? Date.now() : null,
    createdAt: Date.now(),
  });
  return { found: true as const, duplicate: false as const };
}

export type LicenseSnapshot = {
  restaurantId: number;
  planKey: string;
  planName: string;
  status: string;
  features: string[];
  limits: Record<string, number | null>;
  lockedFeatures: Record<string, { requiredPlanKey: string; requiredPlanName: string }>;
  currentPeriodEnd: number;
  syncedAt: number;
  // Downgrade agendado (self-service, ver startOrChangePlan) — o plano/entitlements
  // atuais continuam valendo até currentPeriodEnd; isto é só pra UI avisar o
  // que vai mudar e quando (nunca usado pra decidir acesso agora).
  scheduledPlanKey: string | null;
  scheduledPlanName: string | null;
  /** Só no Comandiva: TV da cozinha liberada e modalidade em vigor. À parte de features, que são do plano. */
  kitchenTv?: { allowed: boolean; mode: KitchenMode };
};

/**
 * O cálculo central do serviço: pra um restaurante, quais features o plano
 * atual libera, quais ficam bloqueadas (e qual o plano mais barato que as
 * libera), e quais são os limites de uso do plano atual.
 */
export async function computeSnapshotForRestaurant(restaurantId: number): Promise<LicenseSnapshot> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");

  let current = await getSubscriptionForRestaurant(restaurantId);
  if (!current) throw new Error("Restaurante sem assinatura cadastrada.");
  // Aplica downgrade/cancelamento agendado que já venceu antes de calcular o
  // snapshot — é assim que a troca "acontece de verdade" pro cliente, sem
  // precisar de cron/worker: todo deployment já consulta isto periodicamente.
  if (Date.now() >= current.subscription.currentPeriodEnd) {
    await applyDueScheduledChanges(current.subscription.id);
    current = await getSubscriptionForRestaurant(restaurantId);
    if (!current) throw new Error("Restaurante sem assinatura cadastrada.");
  }
  const { subscription, plan } = current;

  const [allPlans, allFeatures, allPlanFeatures, currentPlanLimits] = await Promise.all([
    db.select().from(plans).orderBy(plans.position),
    db.select().from(features),
    db.select().from(planFeatures),
    db.select().from(planLimits).where(eq(planLimits.planId, plan.id)),
  ]);

  const plansById = new Map(allPlans.map(candidate => [candidate.id, candidate]));
  // Bloqueia TODAS as features quando a assinatura não está em dia — trial
  // encerrado sem pagamento ('ended'), assinatura cancelada ('canceled',
  // fim do ciclo pago já passou), preapproval pausada no Mercado Pago
  // ('suspended'), pagamento ainda não confirmado pelo Mercado Pago
  // ('payment_pending') ou mensalidade recusada há mais de 5 dias sem
  // regularizar (ver markSubscriptionPastDue/isPastDueGraceExpired). Antes
  // desta auditoria, só 'ended'/past_due-vencido bloqueavam — uma
  // assinatura cancelada ou suspensa pelo Mercado Pago continuava com
  // acesso total pra sempre, porque nada mais reavaliava esse estado
  // (achado H1). 'payment_pending' tinha o mesmo problema, só que pior: o
  // Mercado Pago sempre cria a preapproval como 'pending' ANTES do cliente
  // sequer autorizar o pagamento (ver applyPreapprovalStatus acima), então
  // um checkout simplesmente abandonado (o cliente nunca autoriza) deixava
  // o restaurante com acesso pago liberado de graça pra sempre — bastava
  // iniciar a troca de plano e não terminar (achado C1). O laço abaixo joga
  // toda feature bloqueada em lockedFeatures automaticamente, sem duplicar
  // lógica.
  // A regra fica em clientBilling.isAccessBlocked (o resumo do Tecnocel usa a mesma).
  const isPastDueBlocked = await isPastDueGraceExpired(subscription);
  // Loja do Tecnocel com mensalidade zero (D-88): sem cobrança, nunca bloqueia por pagamento.
  const freeOfCharge = plan.systemKey === "tecnocel" && (await chargedPriceCents(restaurantId, plan.priceCents)) === 0;
  const blocked = isAccessBlocked({ status: subscription.status, pastDueBlocked: isPastDueBlocked, freeOfCharge });
  const currentPlanFeatureIds = blocked ? new Set<string>() : new Set(allPlanFeatures.filter(row => row.planId === plan.id).map(row => row.featureId));

  // Exceção de um plano sem cozinha: libera também o recurso, que dá o painel onde chega o aviso de "pronto".
  let kitchenTv: LicenseSnapshot["kitchenTv"];
  if (plan.systemKey === "comandiva") {
    const planEligible = allPlanFeatures.some(row => row.planId === plan.id && row.featureId === KITCHEN_FEATURE);
    kitchenTv = effectiveKitchenTv({ settings: await readKitchenSettings(db, restaurantId), planEligible, blocked });
    if (kitchenTv.allowed) currentPlanFeatureIds.add(KITCHEN_FEATURE);
  }

  const includedFeatures: string[] = [];
  const lockedFeatures: LicenseSnapshot["lockedFeatures"] = {};

  // Só os recursos do sistema do cliente (o plano dele diz qual é): um restaurante não vê os do Tecnocel.
  for (const feature of allFeatures.filter(candidate => candidate.systemKey === plan.systemKey)) {
    if (currentPlanFeatureIds.has(feature.featureId)) {
      includedFeatures.push(feature.featureId);
      continue;
    }
    // Entre os planos que incluem esta feature, o de menor `position` é o
    // mais barato que a libera — é o que mostramos no convite de upgrade.
    const plansWithFeature = allPlanFeatures
      .filter(row => row.featureId === feature.featureId)
      .map(row => plansById.get(row.planId))
      .filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate))
      .sort((a, b) => a.position - b.position);
    const cheapest = plansWithFeature[0];
    if (cheapest) lockedFeatures[feature.featureId] = { requiredPlanKey: cheapest.key, requiredPlanName: cheapest.name };
  }

  const limits = Object.fromEntries(currentPlanLimits.map(row => [row.resourceKey, row.limitValue]));
  const scheduledPlan = subscription.scheduledPlanId ? plansById.get(subscription.scheduledPlanId) : undefined;

  return {
    restaurantId,
    planKey: plan.key,
    planName: plan.name,
    status: subscription.status,
    features: includedFeatures,
    limits,
    lockedFeatures,
    currentPeriodEnd: subscription.currentPeriodEnd,
    syncedAt: Date.now(),
    scheduledPlanKey: scheduledPlan?.key ?? null,
    scheduledPlanName: scheduledPlan?.name ?? null,
    ...(kitchenTv ? { kitchenTv } : {}),
  };
}
