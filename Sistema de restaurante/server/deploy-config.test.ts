import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Conferência do texto do Dockerfile: o Docker não roda dentro dos testes.
const dockerfile = readFileSync("infra/Dockerfile", "utf8");

describe("infra/Dockerfile", () => {
  it("cria /app/backups com dono node antes de trocar de usuário", () => {
    const created = dockerfile.indexOf("mkdir -p /app/backups && chown node:node /app/backups");
    expect(created).toBeGreaterThan(-1);
    expect(created).toBeLessThan(dockerfile.indexOf("\nUSER node"));
  });
});
