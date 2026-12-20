import { eq } from "drizzle-orm";
import { getDb } from "./client";
import { plans, restaurants, type SubscriptionStatus } from "../../drizzle/schema";

/**
 * Valor e bloqueio da mensalidade por cliente (fase 5 do plano MASTER_LOJAS, D-84 e D-86 do Tecnocel). Fica fora de
 * subscriptions.ts para não crescer aquele arquivo; lá cada cobrança chama chargedPriceCents, o snapshot chama
 * isAccessBlocked e o webhook do Mercado Pago chama isTecnocelPlan.
 */

/** Valor cobrado deste cliente: a mensalidade própria, quando o painel a preencheu; senão, o preço do plano. */
export async function chargedPriceCents(restaurantId: number, planPriceCents: number): Promise<number> {
  const db = await getDb();
  if (!db) return planPriceCents;
  const [row] = await db.select({ monthlyPriceCents: restaurants.monthlyPriceCents }).from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1);
  return row?.monthlyPriceCents ?? planPriceCents;
}

/**
 * Acesso bloqueado pela situação da assinatura: teste vencido sem pagar ("ended"), cancelada, suspensa, pagamento
 * ainda não confirmado ("payment_pending") ou atraso além do prazo (pastDueBlocked). A mesma regra vale para o
 * snapshot de todos os sistemas e para o resumo da mensalidade do Tecnocel.
 */
export function isAccessBlocked(input: { status: SubscriptionStatus; pastDueBlocked: boolean; freeOfCharge?: boolean }): boolean {
  // Loja do Tecnocel com mensalidade zero (D-88): não há cobrança, então nunca há bloqueio por pagamento.
  if (input.freeOfCharge) return false;
  if (input.pastDueBlocked) return true;
  return input.status === "ended" || input.status === "canceled" || input.status === "suspended" || input.status === "payment_pending";
}

/** A assinatura é de um plano do Tecnocel (o plano diz o sistema). */
export async function isTecnocelPlan(planId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const [row] = await db.select({ systemKey: plans.systemKey }).from(plans).where(eq(plans.id, planId)).limit(1);
  return row?.systemKey === "tecnocel";
}
