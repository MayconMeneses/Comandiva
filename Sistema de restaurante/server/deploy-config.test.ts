import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Conferência do texto do Dockerfile: o Docker não roda dentro dos testes.
const dockerfile = readFileSync("infra/Dockerfile", "utf8");

describe("infra/Dockerfile", () => {
  it("instala com versões travadas", () => {
    expect(dockerfile).toContain("corepack pnpm install --frozen-lockfile");
    expect(dockerfile).toMatch(/npm install -g corepack@\d+\.\d+\.\d+ /);
  });

  it("cria /app/backups com dono node antes de trocar de usuário", () => {
    const created = dockerfile.indexOf("mkdir -p /app/backups && chown node:node /app/backups");
    expect(created).toBeGreaterThan(-1);
    expect(created).toBeLessThan(dockerfile.indexOf("\nUSER node"));
  });
});

describe("infra/entrypoint.sh", () => {
  it("não sobe o servidor quando o seed falha", () => {
    const entrypoint = readFileSync("infra/entrypoint.sh", "utf8");
    expect(entrypoint).toMatch(/^set -e$/m);
    expect(entrypoint).toMatch(/^node_modules\/\.bin\/tsx scripts\/seed\.ts$/m);
  });
});

// Sem TLS, o MySQL 8.4 só aceita a primeira conexão após um reinício com esta opção.
describe("endereço do banco", () => {
  it.each(["docker-compose.independent.yml", "config/env.example", "iniciar.sh"])("%s permite reconectar depois que o banco reinicia", file => {
    const urls = readFileSync(file, "utf8").match(/mysql:\/\/\S+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url).toContain("?allowPublicKeyRetrieval=true");
  });
});
