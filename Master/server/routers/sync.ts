import { listPlansWithFeaturesAndLimitsCached } from "../db/plans";
import { computeSnapshotForRestaurant } from "../db/subscriptions";
import { restaurantProcedure, router } from "../_core/trpc";

/** O endpoint que cada deployment de restaurante realmente chama, periodicamente. */
export const syncRouter = router({
  mySnapshot: restaurantProcedure.query(({ ctx }) => computeSnapshotForRestaurant(ctx.restaurant.id)),
  // Catálogo público de planos (preço/features/limites de todos, não só o
  // atual) — usado pela tela "Meu Plano" de cada restaurante pra montar a
  // comparação. Mesma informação pra todo mundo, sem dado sensível.
  // Cada instância só vê os planos do próprio sistema (um restaurante não recebe os planos do Tecnocel e vice-versa).
  plans: restaurantProcedure.query(async ({ ctx }) => (await listPlansWithFeaturesAndLimitsCached()).filter(plan => plan.systemKey === ctx.restaurant.systemKey)),
});
