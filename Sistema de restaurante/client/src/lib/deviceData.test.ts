import { beforeEach, describe, expect, it, vi } from "vitest";
import { eraseDeviceData } from "./deviceData";
import { loadOrderCodes, loadSavedCustomer, saveCustomer, saveOrderCode } from "./savedCustomer";

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    get length() { return store.size; },
    key: (index: number) => [...store.keys()][index] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
});

describe("apagar meus dados deste aparelho", () => {
  it("remove cadastro, códigos, sacolas e envios pendentes, e deixa o resto", () => {
    saveCustomer({ phone: "85999991234", name: "Maria" });
    saveOrderCode("85999991234", "CD-AAAAAAA");
    for (const key of ["comandiva-cart-v1", "mm-table-cart-abc", "mm-pending-order:order.create:checkout", "mm-pending-order:order.create:checkout:display", "tema"]) store.set(key, "x");

    expect(eraseDeviceData()).toBe(true);

    expect(loadSavedCustomer("85999991234")).toBeNull();
    expect(loadOrderCodes("85999991234")).toEqual([]);
    expect([...store.keys()]).toEqual(["tema"]);
  });
});
