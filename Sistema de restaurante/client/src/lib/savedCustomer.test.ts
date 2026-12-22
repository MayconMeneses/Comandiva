import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadSavedCustomer, saveCustomer } from "./savedCustomer";

const store = new Map<string, string>();
const address = { postalCode: "", street: "Rua das Flores", number: "100", complement: "", neighborhood: "Centro", city: "Croatá", state: "CE", reference: "" };

beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) });
});

describe("dados do cliente guardados no aparelho", () => {
  it("preenche só para o mesmo telefone", () => {
    saveCustomer({ phone: "85999991234", name: "Maria", address });
    expect(loadSavedCustomer("85999991234")).toEqual({ phone: "85999991234", name: "Maria", address });
    expect(loadSavedCustomer("85999990000")).toBeNull();
  });

  it("retirada no balcão mantém o endereço já salvo do mesmo telefone", () => {
    saveCustomer({ phone: "85999991234", name: "Maria", address });
    saveCustomer({ phone: "85999991234", name: "Maria Silva" });
    expect(loadSavedCustomer("85999991234")).toMatchObject({ name: "Maria Silva", address });
  });

  it("outro telefone substitui o anterior e não herda o endereço dele", () => {
    saveCustomer({ phone: "85999991234", name: "Maria", address });
    saveCustomer({ phone: "85999990000", name: "João" });
    expect(loadSavedCustomer("85999991234")).toBeNull();
    expect(loadSavedCustomer("85999990000")?.address).toBeNull();
  });

  it("ignora conteúdo corrompido e navegador sem armazenamento", () => {
    store.set("comandiva-customer-v1", "{quebrado");
    expect(loadSavedCustomer("85999991234")).toBeNull();
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("bloqueado"); }, setItem: () => { throw new Error("bloqueado"); } });
    expect(() => saveCustomer({ phone: "85999991234", name: "Maria" })).not.toThrow();
    expect(loadSavedCustomer("85999991234")).toBeNull();
  });
});
