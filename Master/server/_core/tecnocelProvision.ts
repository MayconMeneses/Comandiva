import { createHmac, randomBytes } from "node:crypto";
import { ENV } from "./env";
import { assertSafeDeploymentUrl } from "./urlSafety";

/**
 * Cadastro de loja no Tecnocel (contrato em Loja de celular/docs/PLATFORM_API.md 3.1): POST /platform/stores
 * assinado com HMAC-SHA256 de "timestamp\nnonce\ncorpo" e o segredo TECNOCEL_PROVISION_SECRET. A senha temporária
 * volta só aqui e é mostrada uma vez no painel; nunca vai para log nem banco. Sem redirecionamento, 10 s de limite.
 */
export type TecnocelProvisionInput = {
  clientId: number;
  storeName: string;
  adminName: string;
  adminEmail: string;
  apiKey: string;
  /** Identificador sem dado pessoal (o Tecnocel recusa e-mail no registro de segurança), ex.: master.12. */
  operator: string;
  /** Libera, só para esta loja, um e-mail de login já usado em outra (dono com mais de uma loja). */
  allowSharedEmail?: boolean;
};

export type TecnocelProvisionResult =
  | { ok: true; created: boolean; storeId: number; temporaryPassword: string | null }
  | { ok: false; kind: "not_configured" | "unauthorized" | "conflict" | "invalid" | "unavailable"; message: string };

const MESSAGES = {
  not_configured: "O cadastro no Tecnocel não está configurado (TECNOCEL_URL e TECNOCEL_PROVISION_SECRET).",
  unauthorized: "O Tecnocel recusou a assinatura do Master. Confira se o segredo é o mesmo nos dois .env e o relógio dos servidores.",
  invalid: "O Tecnocel recusou os dados da loja.",
  unavailable: "Não foi possível falar com o Tecnocel agora. A loja ficou registrada aqui: use \"Reenviar cadastro\" depois.",
} as const;

export function tecnocelBaseUrl(): string | null {
  const url = ENV.tecnocelUrl;
  if (!url || ENV.tecnocelProvisionSecret.length < 32) return null;
  if (ENV.tecnocelAllowHttp && /^http:\/\/[^/@]+$/.test(url)) return url;
  try {
    assertSafeDeploymentUrl(url);
  } catch {
    return null;
  }
  return url;
}

export function signTecnocelRequest(secret: string, timestamp: string, nonce: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}\n${nonce}\n${body}`).digest("hex");
}

/** POST assinado ao Tecnocel. "not_configured": sem URL ou segredo; null: não respondeu. Sem redirecionamento. */
export async function postSignedToTecnocel(path: string, payload: unknown, timeoutMs = 10_000): Promise<Response | "not_configured" | null> {
  const base = tecnocelBaseUrl();
  if (!base) return "not_configured";
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString("hex");
  try {
    return await fetch(`${base}${path}`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Tecnocel-Timestamp": timestamp,
        "X-Tecnocel-Nonce": nonce,
        "X-Tecnocel-Signature": signTecnocelRequest(ENV.tecnocelProvisionSecret, timestamp, nonce, body),
      },
      body,
    });
  } catch {
    return null;
  }
}

export async function provisionTecnocelStore(input: TecnocelProvisionInput): Promise<TecnocelProvisionResult> {
  const response = await postSignedToTecnocel("/platform/stores", input);
  if (response === "not_configured") return { ok: false, kind: "not_configured", message: MESSAGES.not_configured };
  if (!response) return { ok: false, kind: "unavailable", message: MESSAGES.unavailable };

  if (response.status === 200 || response.status === 201) {
    const data = (await response.json().catch(() => null)) as { storeId?: unknown; temporaryPassword?: unknown } | null;
    const storeId = data?.storeId;
    const password = data?.temporaryPassword;
    if (typeof storeId !== "number" || !Number.isInteger(storeId) || storeId < 1 || (password !== null && typeof password !== "string")) {
      return { ok: false, kind: "unavailable", message: MESSAGES.unavailable };
    }
    return { ok: true, created: response.status === 201, storeId, temporaryPassword: password ?? null };
  }
  if (response.status === 401) return { ok: false, kind: "unauthorized", message: MESSAGES.unauthorized };
  if (response.status === 409) {
    const data = (await response.json().catch(() => null)) as { code?: unknown } | null;
    const message = data?.code === "email_taken" ? "Este e-mail de login já é usado em outra loja do Tecnocel. Se as lojas são do mesmo dono, uma conta owner pode liberar o e-mail em \"Reenviar cadastro\"." : "Já existe uma loja com este nome no Tecnocel.";
    return { ok: false, kind: "conflict", message };
  }
  if (response.status === 422) return { ok: false, kind: "invalid", message: MESSAGES.invalid };
  return { ok: false, kind: "unavailable", message: MESSAGES.unavailable };
}
