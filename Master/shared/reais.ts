/** "1.299,90", "129,90", "129.90" ou "129" em centavos; null quando não é um valor válido. Sem float: texto e inteiros. */
export function parseReais(texto: string): number | null {
  let limpo = texto.trim().replace(/^R\$\s*/, "");
  // Com vírgula, ela é o separador dos centavos e os pontos são de milhar; sem vírgula, um ponto seguido de 1 ou 2
  // dígitos no fim é o dos centavos.
  limpo = limpo.includes(",") ? limpo.replace(/\./g, "") : limpo.replace(/\.(\d{1,2})$/, ",$1").replace(/\./g, "");
  const m = /^(\d{1,6})(?:,(\d{1,2}))?$/.exec(limpo);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
}
