import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { clearDeviceCookies, confirmDevice, isKitchenTvOpen, kitchenDeviceProcedure, readDeviceCookies, setDeviceCookies, setPairingCookie, TV_CLOSED_MESSAGE } from "../_core/kitchenDeviceAuth";
import { getPairingStatus, reportTokenReuse, requestPairingCode } from "../_core/kitchenDeviceMaster";
import { checkRateLimit } from "../_core/rateLimit";
import { publicProcedure, router } from "../_core/trpc";
import { findDeviceByAccess, findPairing, redeemPairing, rotateSession, savePairing } from "../db/kitchenDevices";
import { markOrderReady, undoOrderReady } from "../db/kitchenReady";
import { getKitchenDeviceQueue } from "../db/kitchenDeviceQueue";

/** Acesso com pelo menos este tempo de vida não precisa ser renovado agora. */
const RENEW_BEFORE_MS = 5 * 60 * 1000;
const orderInput = z.object({ orderId: z.number().int().positive() }).strict();

type DeviceCtx = { device: { deviceId: number; name: string } };
const actorOf = ({ device }: DeviceCtx) => ({ userId: null, deviceId: `kitchen-tv-${device.deviceId}`, tvName: device.name });

/** TV da cozinha: vincular o aparelho por código e operar a fila com a identidade dele. */
export const kitchenDeviceRouter = router({
  /** Ao abrir a tela, de tempos em tempos e quando o acesso vence: diz se este aparelho vale e renova a credencial. */
  connect: publicProcedure.mutation(async ({ ctx }) => {
    const cookies = readDeviceCookies(ctx.req);
    const current = await findDeviceByAccess(cookies.access);
    if (current && current.accessExpiresAt - Date.now() > RENEW_BEFORE_MS) {
      if (await confirmDevice(current)) return { state: "active" as const, deviceName: current.name };
      clearDeviceCookies(ctx, "session");
      return { state: "pair" as const, revoked: true };
    }
    const rotated = await rotateSession(cookies.refresh);
    if (rotated.ok) {
      if (await confirmDevice(rotated.device)) {
        setDeviceCookies(ctx, rotated.tokens);
        return { state: "active" as const, deviceName: rotated.device.name };
      }
      clearDeviceCookies(ctx, "session");
      return { state: "pair" as const, revoked: true };
    }
    if (rotated.reason === "reused") {
      console.warn(`[cozinha-tv] renovação repetida no aparelho ${rotated.deviceId}: acesso revogado`);
      await reportTokenReuse(rotated.deviceId);
    }
    if (cookies.refresh || cookies.access) clearDeviceCookies(ctx, "session");
    return { state: "pair" as const, revoked: rotated.reason !== "unknown" };
  }),

  requestCode: publicProcedure.mutation(async ({ ctx }) => {
    const limit = checkRateLimit(`kitchen-pairing:${ctx.req.ip}`, { maxAttempts: 20, windowMs: 15 * 60 * 1000 });
    if (!limit.allowed) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Muitos códigos pedidos. Tente de novo em ${Math.ceil((limit.retryAfterSeconds ?? 60) / 60)} min.` });
    if (!(await isKitchenTvOpen())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: TV_CLOSED_MESSAGE });
    const previous = await findPairing(readDeviceCookies(ctx.req).pairing);
    const deviceInfo = String(ctx.req.headers["user-agent"] ?? "").replace(/[^\x20-\x7e]/g, "").trim().slice(0, 200);
    const request = await requestPairingCode({ ...(deviceInfo ? { deviceInfo } : {}), ...(previous ? { replacesRequestId: previous.masterRequestId } : {}) });
    if (!request) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Não foi possível gerar o código agora. Tente de novo em instantes." });
    setPairingCookie(ctx, await savePairing(request.requestId));
    // Prazo em duração, não em hora: o relógio de uma TV Box costuma estar errado.
    return { code: request.code, expiresInMs: Math.max(0, request.expiresAt - Date.now()) };
  }),

  /** Mutation: ao ver a aprovação, já grava a credencial no aparelho que pediu o código. */
  pairingStatus: publicProcedure.mutation(async ({ ctx }) => {
    const pairing = await findPairing(readDeviceCookies(ctx.req).pairing);
    if (!pairing) return { status: "none" as const };
    const answer = await getPairingStatus(pairing.masterRequestId);
    if (!answer) return { status: "unavailable" as const };
    if (answer.status !== "approved") return { status: answer.status };
    const tokens = await redeemPairing(pairing.id, { id: answer.deviceId, name: answer.deviceName });
    if (!tokens) {
      clearDeviceCookies(ctx, "pairing");
      return { status: "none" as const };
    }
    setDeviceCookies(ctx, tokens);
    return { status: "approved" as const };
  }),

  queue: kitchenDeviceProcedure.query(() => getKitchenDeviceQueue()),
  markReady: kitchenDeviceProcedure.input(orderInput).mutation(({ input, ctx }) => markOrderReady(input.orderId, actorOf(ctx))),
  undoReady: kitchenDeviceProcedure.input(orderInput).mutation(({ input, ctx }) => undoOrderReady(input.orderId, actorOf(ctx))),
});
