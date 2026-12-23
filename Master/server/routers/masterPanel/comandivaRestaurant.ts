import { TRPCError } from "@trpc/server";
import { assertRestaurantAccess, type SystemScopedAdmin } from "../../_core/systemAccess";

/** Confere o acesso da conta ao cliente e se ele é do Comandiva, o único sistema com cozinha na TV. */
export async function assertComandiva(admin: SystemScopedAdmin, restaurantId: number) {
  const restaurant = await assertRestaurantAccess(admin, restaurantId);
  if (restaurant.systemKey !== "comandiva") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A cozinha na TV existe só no Comandiva." });
  return restaurant;
}
