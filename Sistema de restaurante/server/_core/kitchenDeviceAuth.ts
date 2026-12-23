import { TRPCError } from "@trpc/server";
import { parse as parseCookieHeader } from "cookie";
import type { CookieOptions, Request, Response } from "express";
import { REFRESH_TTL_MS, ACCESS_TTL_MS, findDeviceByAccess, renameDeviceLocally, revokeDeviceLocally, type DeviceIdentity, type DeviceTokens } from "../db/kitchenDevices";
import { getSessionCookieOptions } from "./cookies";
import { getDeviceStatusOnMaster } from "./kitchenDeviceMaster";
import { getLicenseSnapshot } from "./license";
import { publicProcedure } from "./trpc";

const ACCESS_COOKIE = "comandiva_tv_access";
const REFRESH_COOKIE = "comandiva_tv_refresh";
const PAIRING_COOKIE = "comandiva_tv_pairing";
const PAIRING_COOKIE_MS = 24 * 60 * 60 * 1000;

type Ctx = { req: Request; res: Response };

/** Só vão para a API, nunca para outro site (Strict: é também a defesa contra CSRF) e o JavaScript da página não os lê. */
function cookieOptions(req: Request, maxAge: number): CookieOptions {
  return { ...getSessionCookieOptions(req), sameSite: "strict", path: "/api", maxAge };
}

export function readDeviceCookies(req: Request) {
  const cookies = parseCookieHeader(req.headers.cookie ?? "");
  return { access: cookies[ACCESS_COOKIE], refresh: cookies[REFRESH_COOKIE], pairing: cookies[PAIRING_COOKIE] };
}

export function setDeviceCookies({ req, res }: Ctx, tokens: DeviceTokens) {
  res.cookie(ACCESS_COOKIE, tokens.access, cookieOptions(req, ACCESS_TTL_MS));
  res.cookie(REFRESH_COOKIE, tokens.refresh, cookieOptions(req, REFRESH_TTL_MS));
}

export function setPairingCookie({ req, res }: Ctx, secret: string) {
  res.cookie(PAIRING_COOKIE, secret, cookieOptions(req, PAIRING_COOKIE_MS));
}

export function clearDeviceCookies({ req, res }: Ctx, names: "session" | "pairing") {
  for (const name of names === "session" ? [ACCESS_COOKIE, REFRESH_COOKIE] : [PAIRING_COOKIE]) res.clearCookie(name, cookieOptions(req, -1));
}

/** Confere no Master (com cache curto) e grava aqui a revogação, ou o nome novo, que ele informar. */
export async function confirmDevice(device: DeviceIdentity): Promise<boolean> {
  const { active, name } = await getDeviceStatusOnMaster(device.deviceId);
  if (active) {
    if (name && name !== device.name) await renameDeviceLocally(device.deviceId, name);
    return true;
  }
  await revokeDeviceLocally(device.deviceId);
  return false;
}

/** A TV está liberada agora? Depende da assinatura, da autorização e da modalidade, tudo definido no Master. */
export async function isKitchenTvOpen(): Promise<boolean> {
  const { features, kitchenTv } = await getLicenseSnapshot();
  return features.includes("kitchen") && kitchenTv.allowed && kitchenTv.mode !== "PRINT";
}

export const TV_CLOSED_MESSAGE = "A TV da cozinha não está liberada para este restaurante.";

/**
 * Rotas da TV autorizada. Não preenche `ctx.user`: a TV não é um funcionário e nenhuma rota da equipe ou do admin a
 * reconhece. Tudo é conferido em toda chamada: credencial, revogação e liberação da TV.
 */
export const kitchenDeviceProcedure = publicProcedure.use(async ({ ctx, next }) => {
  const device = await findDeviceByAccess(readDeviceCookies(ctx.req).access);
  if (!device || !(await confirmDevice(device))) throw new TRPCError({ code: "UNAUTHORIZED", message: "Este aparelho não está autorizado." });
  if (!(await isKitchenTvOpen())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: TV_CLOSED_MESSAGE });
  return next({ ctx: { ...ctx, device: { deviceId: device.deviceId, name: device.name } } });
});
