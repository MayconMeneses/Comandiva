import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Quem vende e responde pelos dados é o restaurante; o Comandiva é só o fornecedor do sistema (operador, na LGPD). */
const page = (name: string) => readFileSync(resolve(import.meta.dirname, "../client/src/pages", name), "utf-8");

describe("privacidade e termos do site de pedidos", () => {
  it("identificam o restaurante pelas configurações dele, sem nome nem cidade fixos", () => {
    for (const name of ["PrivacyPolicy.tsx", "TermsOfUse.tsx"]) {
      expect(page(name), name).toContain("settings.data?.storeName");
      expect(page(name), name).toContain("settings.data.address");
      expect(page(name), name).not.toMatch(/Croatá|site do Comandiva|O Comandiva não se responsabiliza/);
    }
  });

  it("separam os papéis: restaurante controlador, Comandiva operador e fora da venda", () => {
    expect(page("PrivacyPolicy.tsx")).toMatch(/é o controlador/);
    expect(page("PrivacyPolicy.tsx")).toMatch(/\(operador\)/);
    expect(page("TermsOfUse.tsx")).toMatch(/você compra diretamente do restaurante/);
  });
});
