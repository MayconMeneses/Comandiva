import { z } from "zod";
import { requireAnyFeature, restaurantProcedure, router } from "../../_core/trpc";
import { markOrderReady, undoOrderReady } from "../../db/kitchenReady";

const kitchenProcedure = restaurantProcedure
  .use(requireAnyFeature(["kitchen"]))
  .input(z.object({ orderId: z.number().int().positive(), deviceId: z.string().min(8).max(64).regex(/^[a-zA-Z0-9-]+$/).optional() }));

/** "Pronto" e "desfazer" feitos por alguém da equipe. A TV autorizada usa as mesmas regras por server/routers/kitchenDevice.ts. */
export const adminKitchenRouter = router({
  markOrderReady: kitchenProcedure.mutation(({ input, ctx }) => markOrderReady(input.orderId, { userId: ctx.user?.id ?? null, deviceId: input.deviceId ?? null })),
  undoOrderReady: kitchenProcedure.mutation(({ input, ctx }) => undoOrderReady(input.orderId, { userId: ctx.user?.id ?? null, deviceId: input.deviceId ?? null })),
});
