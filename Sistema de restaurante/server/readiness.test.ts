import express from "express";
import { readFileSync } from "node:fs";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createReadinessHandler, READINESS_ALERT_AFTER } from "./_core/readiness";

describe("/readyz", () => {
  const setup = () => {
    const ping = vi.fn().mockRejectedValue(new Error("banco fora"));
    const alert = vi.fn().mockResolvedValue(undefined);
    const app = express();
    app.get("/readyz", createReadinessHandler(ping, alert));
    return { ping, alert, call: () => request(app).get("/readyz") };
  };

  it("avisa o dono só depois de falhas seguidas", async () => {
    const { alert, call } = setup();
    for (let i = 1; i < READINESS_ALERT_AFTER; i += 1) await call().expect(503);
    expect(alert).not.toHaveBeenCalled();
    await call().expect(503);
    expect(alert).toHaveBeenCalledWith(expect.stringContaining("banco"), expect.stringContaining("banco fora"), "readyz", "CRITICAL", "Banco de dados");
  });

  it("um sucesso zera a contagem", async () => {
    const { ping, alert, call } = setup();
    await call();
    await call();
    ping.mockResolvedValueOnce(undefined);
    await call().expect(200);
    await call();
    await call();
    expect(alert).not.toHaveBeenCalled();
  });

  it("o servidor usa esse handler", () => {
    expect(readFileSync("server/_core/index.ts", "utf8")).toContain('app.get("/readyz", createReadinessHandler())');
  });
});
