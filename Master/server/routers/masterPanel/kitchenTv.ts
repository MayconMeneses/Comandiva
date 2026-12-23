import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { JUSTIFICATION_MAX, JUSTIFICATION_MIN, KITCHEN_MODES } from "../../../shared/kitchenTv";
import { triggerRemoteLicenseSync } from "../../_core/remoteLicenseSync";
import { platformAdminProcedureFor, router } from "../../_core/trpc";
import { getKitchenTvForPanel, saveKitchenTv } from "../../db/kitchenTv";
import { computeSnapshotForRestaurant } from "../../db/subscriptions";
import { assertComandiva } from "./comandivaRestaurant";

const kitchenProcedure = platformAdminProcedureFor("restaurantes");
const restaurantId = z.number().int().positive();

/** Autorização da TV da cozinha e modalidade (impressora, TV ou as duas) de cada restaurante. */
export const masterPanelKitchenTvRouter = router({
  get: kitchenProcedure.input(z.object({ restaurantId })).query(async ({ input, ctx }) => {
    await assertComandiva(ctx.platformAdmin, input.restaurantId);
    const panel = await getKitchenTvForPanel(input.restaurantId);
    const { kitchenTv } = await computeSnapshotForRestaurant(input.restaurantId);
    return { ...panel, effective: kitchenTv ?? { allowed: false, mode: "PRINT" as const } };
  }),

  update: kitchenProcedure
    .input(z.discriminatedUnion("authorized", [
      z.object({ restaurantId, authorized: z.literal(false) }).strict(),
      z.object({ restaurantId, authorized: z.literal(true), mode: z.enum(KITCHEN_MODES), justification: z.string().trim().max(JUSTIFICATION_MAX).optional() }).strict(),
    ]))
    .mutation(async ({ input, ctx }) => {
      const restaurant = await assertComandiva(ctx.platformAdmin, input.restaurantId);
      const result = await saveKitchenTv({ restaurantId: input.restaurantId, change: input, actor: { id: ctx.platformAdmin.id, label: ctx.platformAdmin.email, ip: ctx.req.ip } });
      if (!result.ok) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: result.reason === "no_subscription" ? "Este restaurante ainda não tem assinatura." : `O plano não inclui a cozinha: escreva a justificativa da exceção (mínimo de ${JUSTIFICATION_MIN} letras).`,
        });
      }
      // Só depois de gravar. Se falhar, o restaurante recebe a mudança na sincronização periódica dele.
      const sync = result.changed && restaurant.deploymentUrl ? await triggerRemoteLicenseSync(restaurant.deploymentUrl) : { triggered: false };
      return { changed: result.changed, synced: sync.triggered };
    }),
});
