import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { DEVICE_NAME_MAX, DEVICE_STATION_MAX, isPairingCode, normalizePairingCode } from "../../../shared/kitchenDevices";
import { checkRateLimit, refundRateLimit } from "../../_core/rateLimit";
import { allowedSystems, assertRestaurantAccess, type SystemScopedAdmin } from "../../_core/systemAccess";
import { platformAdminProcedureFor, router } from "../../_core/trpc";
import { changeKitchenDevice, decidePairing, findPairingByCode, getKitchenDevice, listDeviceHistory, listKitchenDevices, type DeviceChange } from "../../db/kitchenDevices";
import { recordPlatformAuditLog } from "../../db/auditLog";
import { computeSnapshotForRestaurant } from "../../db/subscriptions";
import { assertComandiva } from "./comandivaRestaurant";

const deviceProcedure = platformAdminProcedureFor("restaurantes");
const id = z.number().int().positive();
const code = z.string().max(20).transform(normalizePairingCode).refine(isPairingCode, "O código tem 8 letras e números, como aparece na TV.");
const name = z.string().trim().min(2, "Dê um nome ao aparelho.").max(DEVICE_NAME_MAX);
const station = z.string().trim().max(DEVICE_STATION_MAX).optional().transform(value => value || null);

const PROBLEM = {
  not_found: "Código não encontrado. Confira o que aparece na TV.",
  expired: "Esse código venceu. Gere outro na TV.",
  used: "Esse código já foi usado ou cancelado. Gere outro na TV.",
  other_restaurant: "Esse código foi gerado no endereço de outro restaurante. Confira o restaurante escolhido.",
} as const;

type PanelContext = { platformAdmin: SystemScopedAdmin & { id: number; email: string }; req: { ip?: string } };
const actorOf = (ctx: PanelContext) => ({ id: ctx.platformAdmin.id, label: ctx.platformAdmin.email, ip: ctx.req.ip });

/** 10 códigos errados em 15 minutos por administrador; acertar não gasta tentativa. */
async function guessing<T extends { ok: boolean; reason?: string }>(ctx: PanelContext, restaurantId: number, attempt: () => Promise<T>): Promise<T> {
  const key = `kitchen-pairing:${ctx.platformAdmin.id}`;
  const limit = checkRateLimit(key, { maxAttempts: 10, windowMs: 15 * 60 * 1000 });
  if (!limit.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Muitos códigos errados. Tente de novo em ${Math.ceil((limit.retryAfterSeconds ?? 60) / 60)} min.` });
  const result = await attempt();
  if (result.ok) refundRateLimit(key);
  else await recordPlatformAuditLog({ actorAdminId: ctx.platformAdmin.id, actorLabel: ctx.platformAdmin.email, action: "kitchen_device.code_refused", entityType: "restaurant", entityId: restaurantId, after: { reason: result.reason }, ip: ctx.req.ip });
  return result;
}

async function assertTvInUse(restaurantId: number) {
  const { kitchenTv } = await computeSnapshotForRestaurant(restaurantId);
  if (!kitchenTv?.allowed || kitchenTv.mode === "PRINT") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A TV não está liberada neste restaurante. Autorize a TV e escolha \"Só TV\" ou \"Impressora e TV\" antes de vincular o aparelho." });
  }
}

async function changeOwnDevice(ctx: PanelContext, deviceId: number, change: DeviceChange) {
  const device = await getKitchenDevice(deviceId);
  if (!device) throw new TRPCError({ code: "NOT_FOUND", message: "Aparelho não encontrado." });
  await assertRestaurantAccess(ctx.platformAdmin, device.restaurantId);
  const done = await changeKitchenDevice({ restaurantId: device.restaurantId, deviceId, change, actor: actorOf(ctx) });
  if (!done) throw new TRPCError({ code: "NOT_FOUND", message: "Aparelho não encontrado." });
  return { success: true };
}

/** Aparelhos de TV da cozinha: vincular pelo código, renomear, revogar, desvincular e consultar o histórico. */
export const masterPanelKitchenDevicesRouter = router({
  list: deviceProcedure.input(z.object({ restaurantId: id.optional() }).strict()).query(async ({ input, ctx }) => {
    if (input.restaurantId) await assertComandiva(ctx.platformAdmin, input.restaurantId);
    else if (!allowedSystems(ctx.platformAdmin).includes("comandiva")) return [];
    return listKitchenDevices(input.restaurantId);
  }),
  history: deviceProcedure.input(z.object({ restaurantId: id }).strict()).query(async ({ input, ctx }) => {
    await assertComandiva(ctx.platformAdmin, input.restaurantId);
    return listDeviceHistory(input.restaurantId);
  }),
  // Confere antes de confirmar. Mutation: consulta por código não pode ficar em cache nem na URL.
  lookup: deviceProcedure.input(z.object({ restaurantId: id, code }).strict()).mutation(async ({ input, ctx }) => {
    const restaurant = await assertComandiva(ctx.platformAdmin, input.restaurantId);
    const found = await guessing(ctx, restaurant.id, async () => {
      const result = await findPairingByCode(input.code);
      return result.ok && result.request.restaurantId !== restaurant.id ? { ok: false as const, reason: "other_restaurant" as const } : result;
    });
    if (!found.ok) throw new TRPCError({ code: "BAD_REQUEST", message: PROBLEM[found.reason] });
    return { restaurantName: restaurant.name, deviceInfo: found.request.deviceInfo, createdAt: found.request.createdAt, expiresAt: found.request.expiresAt };
  }),
  approve: deviceProcedure.input(z.object({ restaurantId: id, code, name, station }).strict()).mutation(async ({ input, ctx }) => {
    await assertComandiva(ctx.platformAdmin, input.restaurantId);
    await assertTvInUse(input.restaurantId);
    const result = await guessing(ctx, input.restaurantId, () => decidePairing({ code: input.code, restaurantId: input.restaurantId, actor: actorOf(ctx), decision: { approve: true, name: input.name, station: input.station } }));
    if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: PROBLEM[result.reason] });
    return { deviceId: result.deviceId };
  }),
  reject: deviceProcedure.input(z.object({ restaurantId: id, code }).strict()).mutation(async ({ input, ctx }) => {
    await assertComandiva(ctx.platformAdmin, input.restaurantId);
    const result = await guessing(ctx, input.restaurantId, () => decidePairing({ code: input.code, restaurantId: input.restaurantId, actor: actorOf(ctx), decision: { approve: false } }));
    if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: PROBLEM[result.reason] });
    return { success: true };
  }),
  rename: deviceProcedure.input(z.object({ deviceId: id, name, station }).strict()).mutation(({ input, ctx }) => changeOwnDevice(ctx, input.deviceId, { type: "rename", name: input.name, station: input.station })),
  revoke: deviceProcedure.input(z.object({ deviceId: id }).strict()).mutation(({ input, ctx }) => changeOwnDevice(ctx, input.deviceId, { type: "revoke" })),
  unlink: deviceProcedure.input(z.object({ deviceId: id }).strict()).mutation(({ input, ctx }) => changeOwnDevice(ctx, input.deviceId, { type: "unlink" })),
});
