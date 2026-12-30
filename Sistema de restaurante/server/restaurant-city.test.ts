import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cityFromRestaurantAddress } from "../shared/restaurantCity";

describe("cidade do restaurante a partir do endereço cadastrado", () => {
  it.each([
    ["Rua do Mercado, 120, Centro — Sobral/CE", "Sobral", "CE"],
    ["Rua A, 10 - Centro - Ji-Paraná - RO", "Ji-Paraná", "RO"],
    ["Av. Brasil, 55, São João del-Rei-MG", "São João del-Rei", "MG"],
    ["Rua A, 10, Centro, Fortaleza, ce", "Fortaleza", "CE"],
    ["Rua A, 10 — Croatá/CE, CEP 62390-000", "Croatá", "CE"],
  ])("%s", (address, city, state) => {
    expect(cityFromRestaurantAddress(address)).toEqual({ city, state });
  });

  it.each([null, undefined, "", "Rua do Mercado, 120 — Centro", "Rua A, 10/AP", "Praça da Sé, 10, Centro, ZZ"])("sem cidade reconhecível fica vazio: %s", address => {
    expect(cityFromRestaurantAddress(address)).toEqual({ city: "", state: "" });
  });

  it("nenhuma tela de pedido fixa uma cidade", () => {
    for (const file of ["pages/Checkout.tsx", "components/NewCounterOrder.tsx"]) {
      expect(readFileSync(new URL(`../client/src/${file}`, import.meta.url), "utf8"), file).not.toContain("Croatá");
    }
  });
});
