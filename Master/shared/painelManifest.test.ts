import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isPanelPath } from "../server/_core/panelHostGuard";

const PUBLIC_DIR = path.resolve(import.meta.dirname, "../client/public");
const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, "painel.webmanifest"), "utf-8")) as {
  start_url: string;
  display: string;
  icons: Array<{ src: string; sizes: string; purpose: string }>;
};

/** Largura e altura gravadas no cabeçalho do PNG. */
function pngSize(file: string): string {
  const data = fs.readFileSync(path.join(PUBLIC_DIR, file));
  return `${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`;
}

describe("Painel Master instalável", () => {
  it("abre numa tela do painel, nunca na raiz (que no domínio público leva ao site)", () => {
    expect(manifest.start_url).toBe("/painel");
    expect(isPanelPath(manifest.start_url)).toBe(true);
    expect(manifest.display).toBe("standalone");
  });

  it("tem os ícones que o navegador exige, no tamanho anunciado", () => {
    for (const icon of manifest.icons) expect(pngSize(icon.src), icon.src).toBe(icon.sizes);
    expect(manifest.icons.map(icon => `${icon.sizes} ${icon.purpose}`)).toEqual(expect.arrayContaining(["192x192 any", "512x512 any", "512x512 maskable"]));
  });

  it("o HTML comum não oferece a instalação ao visitante do site comercial", () => {
    expect(fs.readFileSync(path.join(PUBLIC_DIR, "../index.html"), "utf-8")).not.toContain("webmanifest");
  });
});
