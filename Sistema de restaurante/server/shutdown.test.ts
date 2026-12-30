import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { createShutdownHandler } from "./_core/shutdown";

const listen = async (server: Server) => {
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
};

describe("desligamento limpo", () => {
  it("termina o pedido em andamento, fecha o banco e só então sai", async () => {
    const events: string[] = [];
    let arrived!: () => void;
    const received = new Promise<void>(done => (arrived = done));
    const server = createServer((_req, res) => {
      arrived();
      setTimeout(() => res.end("pronto", () => events.push("resposta")), 100);
    });
    const url = await listen(server);
    const pending = fetch(url).then(response => response.text());
    await received;
    const code = await new Promise<number>(done => {
      createShutdownHandler(server, async () => events.push("banco"), { exit: done })("SIGTERM");
    });
    expect(await pending).toBe("pronto");
    expect(events).toEqual(["resposta", "banco"]);
    expect(code).toBe(0);
  });

  it("com um pedido preso, sai com erro no prazo máximo", async () => {
    let arrived!: () => void;
    const received = new Promise<void>(done => (arrived = done));
    const server = createServer(() => arrived());
    const url = await listen(server);
    void fetch(url).catch(() => {});
    await received;
    const closeDatabase = vi.fn();
    const code = await new Promise<number>(done => createShutdownHandler(server, closeDatabase, { timeoutMs: 100, exit: done })("SIGTERM"));
    expect(code).toBe(1);
    server.closeAllConnections();
  });

  it.each(["SIGTERM", "SIGINT"] as const)("o servidor de verdade sai com código 0 no %s", async signal => {
    const child = spawn(process.execPath, ["--import", "tsx", "server/_core/index.ts"], {
      env: { PATH: process.env.PATH, NODE_ENV: "test", PORT: "3917", JWT_SECRET: "s".repeat(40), DATABASE_URL: process.env.DATABASE_URL ?? "" },
    });
    let output = "";
    const exited = new Promise<number | null>(done => child.on("exit", done));
    try {
      await new Promise<void>((done, reject) => {
        child.stdout.on("data", chunk => {
          output += chunk;
          if (output.includes("Server running")) done();
        });
        child.on("exit", () => reject(new Error(`o servidor não subiu: ${output}`)));
      });
      child.kill(signal);
      expect(await exited).toBe(0);
      expect(output).toContain(`[shutdown] ${signal}`);
    } finally {
      child.kill("SIGKILL");
    }
  }, 60_000);
});
