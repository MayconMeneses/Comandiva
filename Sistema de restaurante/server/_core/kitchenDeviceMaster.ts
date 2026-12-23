import { z } from "zod";
import { ENV } from "./env";

const TIMEOUT_MS = 3_000;
/** Uma revogação feita no Master vale no restaurante em até este tempo. */
export const DEVICE_CHECK_CACHE_MS = 15_000;
/** Consulta do código repetida pela TV não vira uma chamada ao Master a cada vez. */
const PAIRING_CHECK_CACHE_MS = 2_500;

/** Fala com o Master pela chave de API do restaurante. `null` = sem resposta confiável (fora do ar, Master antigo). */
async function callMaster<T>(procedure: string, input: unknown, schema: z.ZodType<T>): Promise<T | null> {
  if (!ENV.saasCoreUrl || !ENV.saasCoreApiKey) return null;
  try {
    const response = await fetch(`${ENV.saasCoreUrl.replace(/\/+$/, "")}/api/trpc/kitchenDevice.${procedure}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ENV.saasCoreApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { result?: { data?: unknown } };
    const parsed = schema.safeParse(body.result?.data);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const requestSchema = z.object({ requestId: z.number().int().positive(), code: z.string().min(6).max(12), expiresAt: z.number() });
export const requestPairingCode = (input: { deviceInfo?: string; replacesRequestId?: number }) => callMaster("requestPairing", input, requestSchema);

const statusSchema = z.union([
  z.object({ status: z.literal("approved"), deviceId: z.number().int().positive(), deviceName: z.string() }),
  z.object({ status: z.enum(["pending", "expired", "rejected", "cancelled"]) }),
]);
export type PairingStatus = z.infer<typeof statusSchema>;
const pairingCache = new Map<number, { status: PairingStatus | null; checkedAt: number }>();

export async function getPairingStatus(requestId: number, now = Date.now()): Promise<PairingStatus | null> {
  const cached = pairingCache.get(requestId);
  if (cached && now - cached.checkedAt < PAIRING_CHECK_CACHE_MS) return cached.status;
  const status = await callMaster("pairingStatus", { requestId }, statusSchema);
  prune(pairingCache, now);
  pairingCache.set(requestId, { status, checkedAt: now });
  return status;
}

const checkSchema = z.object({ active: z.boolean(), name: z.string().optional() });
type DeviceStatus = z.infer<typeof checkSchema>;
const deviceCache = new Map<number, DeviceStatus & { checkedAt: number }>();

/**
 * O Master revogou este aparelho? Só um "não" explícito revoga. Sem resposta vale o último estado gravado aqui: o Master
 * fora do ar não pode parar a cozinha, e uma revogação já recebida continua valendo pelo banco local.
 */
export async function getDeviceStatusOnMaster(deviceId: number, now = Date.now()): Promise<DeviceStatus> {
  const cached = deviceCache.get(deviceId);
  if (cached && now - cached.checkedAt < DEVICE_CHECK_CACHE_MS) return cached;
  const status = (await callMaster("check", { deviceId }, checkSchema)) ?? { active: true };
  prune(deviceCache, now);
  deviceCache.set(deviceId, { ...status, checkedAt: now });
  return status;
}

export const reportTokenReuse = (deviceId: number) => callMaster("reportReuse", { deviceId }, z.object({ success: z.boolean() }));

export function clearKitchenDeviceCaches() {
  deviceCache.clear();
  pairingCache.clear();
}

function prune(cache: Map<number, { checkedAt: number }>, now: number) {
  if (cache.size < 200) return;
  for (const [key, entry] of cache) if (now - entry.checkedAt > 60_000) cache.delete(key);
}
