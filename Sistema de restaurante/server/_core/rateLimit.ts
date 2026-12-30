import { isIPv6 } from "node:net";

/**
 * IP usado como chave de limite. Em IPv6 cada cliente costuma ter uma rede /64
 * inteira e trocaria de endereço a cada tentativa: agrupa pelos 4 primeiros
 * blocos. IPv4 (inclusive mapeado em "::ffff:") fica como está.
 */
export function rateLimitIp(ip: string | undefined): string {
  if (!ip) return "sem-ip";
  const address = ip.split("%")[0]!.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) return mapped[1]!;
  if (!isIPv6(address)) return address;
  const [head, tail] = address.replace(/\d+\.\d+\.\d+\.\d+$/, "0:0").split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return `${groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(":")}::/64`;
}

const attempts = new Map<string, { count: number; firstAttemptAt: number; windowMs: number }>();

const WINDOW_MS = 10 * 60 * 1000; // 10 minutos
const MAX_ATTEMPTS = 8;

// Evita crescimento infinito do mapa em memória ao longo do tempo.
setInterval(() => {
  const now = Date.now();
  // Cada chave vence na própria janela (há limites de 1h além dos de 10min).
  for (const [key, entry] of attempts) {
    if (now - entry.firstAttemptAt > entry.windowMs) attempts.delete(key);
  }
}, WINDOW_MS).unref();

/**
 * Limitador simples por chave (ex.: IP + usuário) para reduzir o risco de
 * força bruta em login. Não substitui um WAF/serviço dedicado, mas é uma
 * proteção básica sem precisar de infraestrutura extra (Redis etc.) para um
 * sistema de porte pequeno/médio como este.
 *
 * `options` sobrescreve o limite/janela padrão (pensados pra força bruta de
 * login) — usado pelo webhook do Mercado Pago, que é tráfego legítimo
 * servidor-a-servidor (não tentativa de invasão) e pode facilmente passar de
 * 8 notificações em 10min numa correria de pedidos com cartão; nesse caso,
 * silenciar como se fosse abuso significa perder a confirmação real do
 * pagamento (o MP trata qualquer 2xx como "entregue" e não reenvia).
 */
export function checkRateLimit(key: string, options?: { maxAttempts?: number; windowMs?: number }): { allowed: boolean; retryAfterSeconds?: number } {
  const maxAttempts = options?.maxAttempts ?? MAX_ATTEMPTS;
  const windowMs = options?.windowMs ?? WINDOW_MS;
  const now = Date.now();
  const entry = attempts.get(key);

  if (!entry || now - entry.firstAttemptAt > windowMs) {
    attempts.set(key, { count: 1, firstAttemptAt: now, windowMs });
    return { allowed: true };
  }

  if (entry.count >= maxAttempts) {
    const retryAfterSeconds = Math.ceil((entry.firstAttemptAt + windowMs - now) / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(retryAfterSeconds, 1) };
  }

  entry.count += 1;
  return { allowed: true };
}

/** Devolve uma tentativa (ex.: login certo não gasta o limite do usuário). */
export function refundRateLimit(key: string) {
  const entry = attempts.get(key);
  if (entry && entry.count > 0) entry.count -= 1;
}

/** Limpa as tentativas de uma chave (chamar após login bem-sucedido). */
export function clearRateLimit(key: string) {
  attempts.delete(key);
}

const distinctAttempts = new Map<string, { values: Set<string>; firstAttemptAt: number }>();

setInterval(() => {
  const cutoff = Date.now() - WINDOW_MS;
  for (const [key, entry] of distinctAttempts) {
    if (entry.firstAttemptAt < cutoff) distinctAttempts.delete(key);
  }
}, WINDOW_MS).unref();

/**
 * Como checkRateLimit, mas o limite é sobre quantos *valores diferentes*
 * (telefones, tokens de mesa) uma mesma chave (normalmente IP) tentou — não
 * sobre o total de requisições. Existe pra impedir alguém de varrer vários
 * telefones/tokens em sequência (enumeração), sem punir quem fica com a
 * própria página de acompanhamento aberta consultando o mesmo valor em loop
 * automático: repetir o mesmo valor nunca conta contra o limite.
 */
export function checkDistinctRateLimit(bucketKey: string, value: string, maxDistinct: number): { allowed: boolean; retryAfterSeconds?: number } {
  const now = Date.now();
  const entry = distinctAttempts.get(bucketKey);

  if (!entry || now - entry.firstAttemptAt > WINDOW_MS) {
    distinctAttempts.set(bucketKey, { values: new Set([value]), firstAttemptAt: now });
    return { allowed: true };
  }

  if (entry.values.has(value)) return { allowed: true };

  if (entry.values.size >= maxDistinct) {
    const retryAfterSeconds = Math.ceil((entry.firstAttemptAt + WINDOW_MS - now) / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(retryAfterSeconds, 1) };
  }

  entry.values.add(value);
  return { allowed: true };
}
