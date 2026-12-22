import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_ROUTES, formatIsoDateBr, isKnownClientPath, NOT_FOUND_TITLE, titleForPath } from "./clientRoutes";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("rotas do cliente", () => {
  it("são as mesmas declaradas em App.tsx", () => {
    const declared = Array.from(read("client/src/App.tsx").matchAll(/<Route path="([^"]+)"/g), match => match[1]);
    expect(declared.filter(route => route !== "/404").sort()).toEqual(Object.keys(CLIENT_ROUTES).sort());
  });

  it("reconhece telas reais, inclusive com parâmetro e barra final", () => {
    for (const url of ["/", "/faq", "/faq/", "/FAQ", "/mesa/abc-123", "/admin/comprovante/42"]) {
      expect(isKnownClientPath(url), url).toBe(true);
    }
  });

  it("recusa endereços que não existem", () => {
    for (const url of ["/nao-existe", "/.env", "/.git/HEAD", "/mesa", "/mesa/a/b", "/404", "/assets/sumiu.js"]) {
      expect(isKnownClientPath(url), url).toBe(false);
    }
  });

  it("dá um título próprio a cada tela", () => {
    const titles = Object.values(CLIENT_ROUTES);
    expect(new Set(titles).size).toBe(titles.length);
    expect(titleForPath("/faq")).toBe("Perguntas frequentes — Comandiva");
    expect(titleForPath("/nao-existe")).toBe(NOT_FOUND_TITLE);
  });
});

describe("sitemap e data dos documentos", () => {
  it("lista só telas existentes, no domínio atual", () => {
    const urls = Array.from(read("client/public/sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g), match => new URL(match[1]));
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.origin).toBe("https://comandiva.mmsystem.tech");
      expect(isKnownClientPath(url.pathname), url.pathname).toBe(true);
    }
  });

  it("formata a data da versão sem trocar o dia", () => {
    expect(formatIsoDateBr("2026-10-07")).toBe("07/10/2026");
  });
});
