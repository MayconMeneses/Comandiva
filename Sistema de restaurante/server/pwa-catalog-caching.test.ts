import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG_RUNTIME_CACHING } from "../pwa.config";

/**
 * Loja fechada, preço e promoção não podem sair velhos do Service Worker com a rede funcionando: rede primeiro, cópia
 * salva só sem rede (ou lenta). O tRPC junta várias consultas na mesma URL.
 */
function ruleFor(path: string) {
  const url = new URL(`https://exemplo.test/api/trpc/${path}?batch=1`);
  return CATALOG_RUNTIME_CACHING.find(rule => {
    // Reconstrói a função a partir do texto, como o Workbox faz no sw.js: nada de fora pode ser usado.
    const pattern = new Function(`return (${String(rule.urlPattern)})`)() as (input: { url: URL }) => boolean;
    return pattern({ url });
  });
}

describe("cache do cardápio no Service Worker", () => {
  it.each(["catalog.settings", "catalog.list", "catalog.promotions", "catalog.list,catalog.settings", "catalog.faqItems,catalog.promotions"])("%s vai primeiro à rede, com prazo curto e cópia salva", path => {
    const rule = ruleFor(path);
    expect(rule?.handler).toBe("NetworkFirst");
    expect(rule?.options?.networkTimeoutSeconds).toBeLessThanOrEqual(5);
    expect(rule?.options?.cacheName).toBe("mm-catalog-api");
  });

  it("o restante do cardápio continua abrindo da cópia enquanto atualiza", () => {
    expect(ruleFor("catalog.events,catalog.faqItems")?.handler).toBe("StaleWhileRevalidate");
  });

  it.each(["order.track", "catalog.list,order.preview", "admin.operationalSnapshot"])("%s nunca é cacheado por estas regras", path => {
    expect(ruleFor(path)).toBeUndefined();
  });

  it("o vite.config.ts usa estas regras antes do NetworkOnly", () => {
    const config = readFileSync(resolve(import.meta.dirname, "../vite.config.ts"), "utf8");
    expect(config.indexOf("...CATALOG_RUNTIME_CACHING")).toBeGreaterThan(-1);
    expect(config.indexOf("...CATALOG_RUNTIME_CACHING")).toBeLessThan(config.indexOf('handler: "NetworkOnly"'));
  });
});
