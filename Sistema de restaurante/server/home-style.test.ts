import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const homeSource = readFileSync(new URL("../client/src/pages/Home.tsx", import.meta.url), "utf8");
const headerSource = readFileSync(new URL("../client/src/components/storefront/StoreHeader.tsx", import.meta.url), "utf8");
const tableSource = readFileSync(new URL("../client/src/pages/TableSession.tsx", import.meta.url), "utf8");
const tableHeaderSource = readFileSync(new URL("../client/src/components/table/TableHeader.tsx", import.meta.url), "utf8");
const appSource = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");

describe("cartões públicos do cardápio", () => {
  it("oferece a lua, que troca claro e escuro, no cardápio e na mesa", () => {
    expect(tableHeaderSource).toContain("<ThemeMoon />");
    expect(tableSource).toContain("<TableHeader ");
    expect(headerSource).toContain("<ThemeMoon />");
    expect(homeSource).toContain("<StoreHeader ");
    // Sem outro seletor de tema, quem tinha escolhido escuro na mesa antiga não pode ficar preso nele no painel.
    expect(appSource).toContain('<ThemeProvider defaultTheme="light">');
  });

  it("usa o logotipo enviado no cabeçalho público", () => {
    expect(headerSource).toContain("/comandiva-icon.png");
    expect(headerSource).toContain('alt="Logotipo Comandiva"');
  });
});
