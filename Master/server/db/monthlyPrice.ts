import { eq } from "drizzle-orm";
import { getDb } from "./client";
import { restaurants } from "../../drizzle/schema";
import { updateSubscriptionPreapproval } from "../_core/mercadoPagoBilling";
import { ENV } from "../_core/env";
import { getSubscriptionForRestaurant } from "./subscriptions";

/**
 * Grava a mensalidade própria de um cliente (D-84 do Tecnocel). Com cobrança automática ativa no Mercado Pago, troca
 * primeiro o valor da próxima cobrança lá; se o Mercado Pago recusar ou não estiver configurado, lança e nada muda
 * aqui (o valor do painel nunca fica diferente do que será cobrado). Sem cobrança ativa, o valor vale no próximo
 * checkout. Promoção de lançamento não se aplica ao Tecnocel (D-86), então o valor vai cheio.
 */
export async function setMonthlyPrice(restaurantId: number, monthlyPriceCents: number | null): Promise<{ before: number | null; gatewayUpdated: boolean }> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const [row] = await db.select({ monthlyPriceCents: restaurants.monthlyPriceCents }).from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  if (!row) throw new Error("Cliente não encontrado.");
  const current = await getSubscriptionForRestaurant(restaurantId);
  if (!current) throw new Error("Cliente sem assinatura cadastrada.");
  // Plano sem preço (plano base do Tecnocel): o valor da loja é o único preço, não dá para "voltar ao plano".
  if (monthlyPriceCents === null && current.plan.priceCents <= 0) throw new Error("Esta loja não tem preço de plano: informe o valor da mensalidade.");

  let gatewayUpdated = false;
  const gatewayId = current.subscription.gatewaySubscriptionId;
  if (current.subscription.status === "active" && gatewayId) {
    if (!ENV.mercadoPagoAccessToken) throw new Error("A cobrança automática está ativa, mas o Mercado Pago não está configurado aqui: o valor não foi mudado.");
    await updateSubscriptionPreapproval({ accessToken: ENV.mercadoPagoAccessToken, preapprovalId: gatewayId, amountCents: monthlyPriceCents ?? current.plan.priceCents });
    gatewayUpdated = true;
  }
  await db.update(restaurants).set({ monthlyPriceCents, updatedAt: Date.now() }).where(eq(restaurants.id, restaurantId));
  return { before: row.monthlyPriceCents ?? null, gatewayUpdated };
}
