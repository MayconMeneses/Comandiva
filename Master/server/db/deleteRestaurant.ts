import { and, eq } from "drizzle-orm";
import { billingPayments, restaurants, subscriptions, supportSessions } from "../../drizzle/schema";
import { getDb } from "./client";

/**
 * Apaga de vez um cliente do Tecnocel no Master, numa transação. Só chamar depois que a loja saiu do Tecnocel. Devolve
 * o resumo do que foi pago, para a auditoria. platform_audit_log e subscription_events ficam: o banco proíbe apagá-los
 * (migração 0003), e não guardam dado de cliente da loja.
 */
export async function deleteTecnocelRestaurant(restaurantId: number): Promise<{ payments: number; paidCents: number }> {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  return db.transaction(async tx => {
    const [target] = await tx.select({ id: restaurants.id }).from(restaurants)
      .where(and(eq(restaurants.id, restaurantId), eq(restaurants.systemKey, "tecnocel"))).limit(1);
    if (!target) throw new Error("Loja do Tecnocel não encontrada.");
    const summary = { payments: 0, paidCents: 0 };
    const [subscription] = await tx.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.restaurantId, restaurantId)).limit(1);
    if (subscription) {
      const paid = await tx.select({ amountCents: billingPayments.amountCents }).from(billingPayments)
        .where(and(eq(billingPayments.subscriptionId, subscription.id), eq(billingPayments.status, "paid")));
      summary.payments = paid.length;
      summary.paidCents = paid.reduce((total, row) => total + row.amountCents, 0);
      await tx.delete(billingPayments).where(eq(billingPayments.subscriptionId, subscription.id));
      await tx.delete(subscriptions).where(eq(subscriptions.id, subscription.id));
    }
    await tx.delete(supportSessions).where(eq(supportSessions.restaurantId, restaurantId));
    await tx.delete(restaurants).where(eq(restaurants.id, restaurantId));
    return summary;
  });
}
