// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CART_STORAGE_KEY, loadStoredCart, removeSentItems, saveStoredCart } from "./cartStorage";

describe("carrinho salvo no navegador", () => {
  beforeEach(() => localStorage.clear());

  it("grava e lê de volta o mesmo carrinho", () => {
    saveStoredCart(DEFAULT_CART_STORAGE_KEY, [{ id: "a", productId: 1 }]);
    expect(loadStoredCart(DEFAULT_CART_STORAGE_KEY)).toEqual([{ id: "a", productId: 1 }]);
  });

  it("usa a chave da Comandiva e ignora a chave antiga do nome anterior", () => {
    expect(DEFAULT_CART_STORAGE_KEY).toBe("comandiva-cart-v1");
    localStorage.setItem("mm-system-creator-cart-v1", JSON.stringify([{ id: "velho" }]));
    expect(loadStoredCart(DEFAULT_CART_STORAGE_KEY)).toEqual([]);
  });

  it("carrinhos de contextos diferentes (site x mesa) não se misturam", () => {
    saveStoredCart(DEFAULT_CART_STORAGE_KEY, [{ id: "site" }]);
    saveStoredCart("mm-table-cart-abc", [{ id: "mesa" }]);
    expect(loadStoredCart(DEFAULT_CART_STORAGE_KEY)).toEqual([{ id: "site" }]);
    expect(loadStoredCart("mm-table-cart-abc")).toEqual([{ id: "mesa" }]);
  });

  it("JSON corrompido ou que não é lista vira carrinho vazio", () => {
    localStorage.setItem(DEFAULT_CART_STORAGE_KEY, "{nao-e-json");
    expect(loadStoredCart(DEFAULT_CART_STORAGE_KEY)).toEqual([]);
    localStorage.setItem(DEFAULT_CART_STORAGE_KEY, "{\"a\":1}");
    expect(loadStoredCart(DEFAULT_CART_STORAGE_KEY)).toEqual([]);
  });
});

describe("removeSentItems", () => {
  it("desconta a quantidade enviada e mantém o que é diferente (adicional ou observação)", () => {
    const line = (quantity: number, note?: string, addons: number[] = []) => ({ productId: 1, quantity, note, addons: addons.map(id => ({ id })) });
    expect(removeSentItems([line(3), line(1, "sem cebola"), line(1, undefined, [7])], [{ productId: 1, quantity: 2, addonOptionIds: [] }]))
      .toEqual([line(1), line(1, "sem cebola"), line(1, undefined, [7])]);
  });
});
