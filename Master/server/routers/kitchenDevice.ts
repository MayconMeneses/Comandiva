import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { changeKitchenDevice, checkKitchenDevice, createPairingRequest, getPairingStatus } from "../db/kitchenDevices";
import { restaurantProcedure, router } from "../_core/trpc";

const id = z.number().int().positive();

/**
 * Chamado pelo servidor do restaurante, com a chave de API dele (como sync.mySnapshot), nunca pela TV. O restaurante sai
 * sempre de `ctx.restaurant`: nenhuma rota aceita um restaurantId enviado.
 */
export const kitchenDeviceRouter = router({
  requestPairing: restaurantProcedure
    .input(z.object({ deviceInfo: z.string().trim().max(200).optional(), replacesRequestId: id.optional() }).strict())
    .mutation(async ({ input, ctx }) => {
      const request = await createPairingRequest({ restaurantId: ctx.restaurant.id, deviceInfo: input.deviceInfo || null, replacesRequestId: input.replacesRequestId });
      if (!request) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Muitos códigos em aberto. Aguarde alguns minutos." });
      return request;
    }),
  pairingStatus: restaurantProcedure.input(z.object({ requestId: id }).strict()).mutation(({ input, ctx }) => getPairingStatus(ctx.restaurant.id, input.requestId)),
  check: restaurantProcedure.input(z.object({ deviceId: id }).strict()).mutation(({ input, ctx }) => checkKitchenDevice(ctx.restaurant.id, input.deviceId)),
  // Uma renovação já aposentada foi apresentada de novo: sinal de credencial copiada.
  reportReuse: restaurantProcedure.input(z.object({ deviceId: id }).strict()).mutation(async ({ input, ctx }) => {
    await changeKitchenDevice({ restaurantId: ctx.restaurant.id, deviceId: input.deviceId, change: { type: "token_reuse" }, actor: { id: null, label: `restaurant:${ctx.restaurant.name}`, ip: ctx.req.ip } });
    return { success: true };
  }),
});
