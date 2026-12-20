import { eq } from "drizzle-orm";
import { getDb } from "./client";
import { restaurants, subscriptions } from "../../drizzle/schema";
import { updateSubscriptionPreapproval } from "../_core/mercadoPagoBilling";
import { ENV } from "../_core/env";
import { applyGatewayPreapprovalAction } from "./preapprovalGateway";
import { getSubscriptionForRestaurant, recordEvent } from "./subscriptions";

/** Prazo para pagar quando a loja sai da mensalidade zero (D-88): segue liberada e paga dentro dele. */
export const LEAVING_FREE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Grava a mensalidade própria de um cliente (D-84 e D-88 do Tecnocel). Com cobrança automática ativa no Mercado Pago,
 * troca primeiro o valor da próxima cobrança lá; se o Mercado Pago recusar ou não estiver configurado, lança e nada
 * muda aqui (o valor do painel nunca fica diferente do que será cobrado). Sem cobrança ativa, o valor vale no próximo
 * checkout. Promoção de lançamento não se aplica ao Tecnocel (D-86), então o valor vai cheio.
 *
 * Valor zero (D-88): a loja fica sem cobrança e nunca é bloqueada por pagamento. A cobrança automática que houver é
 * cancelada no Mercado Pago (que não aceita R$ 0). Ao sair do zero, a loja ganha 7 dias para pagar o valor novo.
 */
export async function setMonthlyPrice(
  restaurantId: number,
  monthlyPriceCents: number | null,
): Promise<{ before: number | null; gatewayUpdated: boolean; gatewayCancelled: boolean; graceEndsAt: number | null }> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [row] = await db.select({ monthlyPriceCents: restaurants.monthlyPriceCents }).from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  if (!row) throw new Error("Cliente não encontrado.");
  const current = await getSubscriptionForRestaurant(restaurantId);
  if (!current) throw new Error("Cliente sem assinatura cadastrada.");
  // Plano sem preço (plano base do Tecnocel): o valor da loja é o único preço, não dá para "voltar ao plano". Zero é
  // um valor escolhido (sem cobrança); vazio não é.
  if (monthlyPriceCents === null && current.plan.priceCents <= 0) throw new Error("Esta loja não tem preço de plano: informe o valor da mensalidade.");

  const { subscription } = current;
  const gatewayId = subscription.gatewaySubscriptionId;
  const becomingFree = monthlyPriceCents === 0 && row.monthlyPriceCents !== 0;
  const leavingFree = row.monthlyPriceCents === 0 && monthlyPriceCents !== 0;
  let gatewayUpdated = false;
  let gatewayCancelled = false;

  if (monthlyPriceCents === 0) {
    if (gatewayId) {
      await applyGatewayPreapprovalAction({ preapprovalId: gatewayId, action: "cancel", unchanged: "O valor não foi mudado" });
      gatewayCancelled = true;
    }
  } else if (subscription.status === "active" && gatewayId) {
    if (!ENV.mercadoPagoAccessToken) throw new Error("A cobrança automática está ativa, mas o Mercado Pago não está configurado aqui: o valor não foi mudado.");
    await updateSubscriptionPreapproval({ accessToken: ENV.mercadoPagoAccessToken, preapprovalId: gatewayId, amountCents: monthlyPriceCents ?? current.plan.priceCents });
    gatewayUpdated = true;
  }

  const now = Date.now();
  await db.update(restaurants).set({ monthlyPriceCents, updatedAt: now }).where(eq(restaurants.id, restaurantId));
  if (gatewayCancelled) {
    // Sem o id, o aviso de cancelamento que o Mercado Pago manda depois não acha a assinatura nem muda o status.
    await db.update(subscriptions).set({ gatewaySubscriptionId: null, scheduledPlanId: null, updatedAt: now }).where(eq(subscriptions.id, subscription.id));
  }
  if (becomingFree) await recordEvent(subscription.id, "free_of_charge_started", { monthlyPriceCents: row.monthlyPriceCents }, { monthlyPriceCents: 0, gatewayCancelled }, "platform_admin");

  let graceEndsAt: number | null = null;
  if (leavingFree) {
    // Volta como teste de 7 dias: a loja segue liberada, "Sua mensalidade" mostra o valor e o botão de pagar, e a
    // reconciliação a encerra (bloqueio) se não pagar até o fim do prazo. Uma autorização antiga que exista é
    // cancelada pelo próprio checkout antes de criar a nova.
    graceEndsAt = now + LEAVING_FREE_GRACE_MS;
    await db
      .update(subscriptions)
      .set({ status: "trial", currentPeriodStart: now, currentPeriodEnd: graceEndsAt, pastDueSince: null, scheduledPlanId: null, updatedAt: now })
      .where(eq(subscriptions.id, subscription.id));
    await recordEvent(subscription.id, "free_of_charge_ended", { status: subscription.status, monthlyPriceCents: 0 }, { status: "trial", monthlyPriceCents, graceEndsAt }, "platform_admin");
  }
  return { before: row.monthlyPriceCents ?? null, gatewayUpdated, gatewayCancelled, graceEndsAt };
}
