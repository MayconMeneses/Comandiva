const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));

export type CityState = { city: string; state: string };

/**
 * Cidade e UF do endereço cadastrado em Configuração ("Rua, número, bairro —
 * cidade/UF"). Sem cidade reconhecível devolve vazio: o cliente preenche, em vez
 * de o pedido sair com uma cidade que ninguém informou.
 */
export function cityFromRestaurantAddress(address: string | null | undefined): CityState {
  const nothing = { city: "", state: "" };
  const withoutCep = (address ?? "").trim().replace(/[\s,.;–—-]*(?:CEP:?\s*)?\d{5}-?\d{3}[\s.]*$/i, "").replace(/[\s.]+$/, "");
  const match = /^(.+?)\s*[/,–—-]\s*([A-Za-z]{2})$/s.exec(withoutCep);
  if (!match) return nothing;
  const state = match[2]!.toUpperCase();
  // Hífen só separa quando tem espaço em volta: "Ji-Paraná" é uma cidade só.
  const city = match[1]!.split(/[,\n–—]|\s-\s/).pop()!.trim();
  if (!UFS.has(state) || city.length < 2 || /\d/.test(city)) return nothing;
  return { city, state };
}
