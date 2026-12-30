/**
 * Nunca enviar segredos por engano num alerta nem no log — o texto normalmente vem de
 * stack traces/mensagens de erro internas, não de entrada de usuário, mas
 * aplicamos uma rede de segurança mesmo assim.
 */
export function redactSecrets(text: string): string {
  return text
    // Erro de query do Drizzle traz "Failed query: ... params: <valores>": os valores são
    // dados de cliente (nome, telefone, endereço) — nunca devem ir pra Telegram/e-mail.
    .replace(/(params:\s*)[^\n]*/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)\S+/gi, "$1[REDACTED]")
    .replace(/((?:api[_-]?key|secret|password|senha|token)["'\s:=]+)[^\s"']{4,}/gi, "$1[REDACTED]");
}
