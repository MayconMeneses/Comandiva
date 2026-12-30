import type { Server } from "node:http";

// O Docker manda SIGKILL 10s depois do SIGTERM: o prazo precisa acabar antes.
export const SHUTDOWN_TIMEOUT_MS = 8_000;

/**
 * Desligamento limpo (deploy/restart): para de aceitar conexões, espera os
 * pedidos em andamento, fecha o banco e sai. Passado o prazo, sai assim mesmo.
 */
export function createShutdownHandler(server: Server, closeDatabase: () => Promise<unknown>, { timeoutMs = SHUTDOWN_TIMEOUT_MS, exit = (code: number) => process.exit(code) } = {}) {
  let started = false;
  return (signal: string) => {
    if (started) return;
    started = true;
    console.log(`[shutdown] ${signal} recebido, encerrando...`);
    const deadline = setTimeout(() => {
      console.error(`[shutdown] Não terminou em ${timeoutMs}ms, saindo mesmo assim.`);
      exit(1);
    }, timeoutMs);
    // Conexões keep-alive que ficam livres depois da resposta seguram o close().
    const idle = setInterval(() => server.closeIdleConnections(), 200);
    server.close(async () => {
      clearInterval(idle);
      let code = 0;
      try {
        await closeDatabase();
      } catch (error) {
        console.error("[shutdown] Erro ao fechar o banco:", error);
        code = 1;
      }
      clearTimeout(deadline);
      exit(code);
    });
    server.closeIdleConnections();
  };
}
