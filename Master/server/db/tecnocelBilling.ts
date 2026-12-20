import { chargedPriceCents, isAccessBlocked } from "./clientBilling";
import { computeSnapshotForRestaurant, getSubscriptionForRestaurant, isPastDueGraceExpired, PAST_DUE_GRACE_MS } from "./subscriptions";

/**
 * Resumo da mensalidade de uma loja do Tecnocel (fase 5 do plano MASTER_LOJAS, D-86). A decisão de bloquear é do
 * Master: o Tecnocel não conhece o início do atraso nem o prazo de 5 dias, então recebe `blocked` pronto, mais o que a
 * tela "Sua mensalidade" mostra (valor, vencimento, prazo do atraso). Datas em milissegundos, valor em centavos.
 */
export type TecnocelBillingSummary = {
  status: string;
  blocked: boolean;
  amountCents: number;
  planKey: string;
  planName: string;
  currentPeriodEnd: number;
  pastDueSince: number | null;
  graceEndsAt: number | null;
  autoBilling: boolean;
};

export async function tecnocelBillingSummary(restaurantId: number): Promise<TecnocelBillingSummary> {
  // O snapshot aplica antes o que já venceu (teste encerrado, ciclo novo, aviso do atraso); o resumo lê o resultado.
  await computeSnapshotForRestaurant(restaurantId);
  const current = await getSubscriptionForRestaurant(restaurantId);
  if (!current) throw new Error("Loja sem assinatura cadastrada.");
  const { subscription, plan } = current;
  const pastDueBlocked = await isPastDueGraceExpired(subscription);
  const amountCents = await chargedPriceCents(restaurantId, plan.priceCents);
  return {
    status: subscription.status,
    blocked: isAccessBlocked({ status: subscription.status, pastDueBlocked, freeOfCharge: amountCents === 0 }),
    amountCents,
    planKey: plan.key,
    planName: plan.name,
    currentPeriodEnd: subscription.currentPeriodEnd,
    pastDueSince: subscription.status === "past_due" ? subscription.pastDueSince : null,
    graceEndsAt: subscription.status === "past_due" && subscription.pastDueSince ? subscription.pastDueSince + PAST_DUE_GRACE_MS : null,
    autoBilling: subscription.status === "active" && Boolean(subscription.gatewaySubscriptionId),
  };
}
