// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Dados e pagamento: o que o cliente preenche é exatamente o que vai no pedido, e nada segue com algo faltando. */
const { create, state } = vi.hoisted(() => ({ create: vi.fn(), state: { routes: [] as unknown[], pix: true, preview: {} as Record<string, unknown> } }));
const item = { id: "i1", productId: 7, name: "X-Burguer", basePriceCents: 2000, quantity: 2, note: "sem cebola", addons: [{ id: 70, groupId: 1, groupName: "Adicionais", name: "Queijo", priceCents: 300 }] };
const route = { id: 5, name: "Centro", neighborhoods: null, city: "Croatá", deliveryFeeCents: 700, estimatedDeliveryMin: 20, estimatedDeliveryMax: 35 };

vi.mock("@/contexts/CartContext", () => ({ useCart: () => ({ items: [item], subtotalCents: 4600, clearCart: vi.fn() }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/checkout", vi.fn()] }));
vi.mock("@/lib/trpc", () => {
  const query = (read: () => unknown) => ({ useQuery: () => ({ data: read(), isLoading: false, error: null }) });
  const mutation = (mutate: unknown) => ({ useMutation: () => ({ isPending: false, isPaused: false, failureCount: 0, error: null, mutate }) });
  return { trpc: {
    catalog: { settings: query(() => ({ address: "Rua A, 1 — Croatá/CE", phone: "88999990000", deliveryFeeCents: 500, minimumOrderCents: 0 })), deliveryRoutes: query(() => state.routes), promotions: query(() => []) },
    order: { paymentCapabilities: query(() => ({ pix: state.pix, pixKey: null, card: false })), preview: query(() => state.preview), create: mutation(create), createCardPayment: mutation(vi.fn()), createPixPayment: mutation(vi.fn()) },
  } };
});

import { saveCustomer } from "../client/src/lib/savedCustomer";
import Checkout from "../client/src/pages/Checkout";

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const confirm = () => screen.getByRole<HTMLButtonElement>("button", { name: /Confirmar pedido/ });
const fill = () => { type("Telefone", "88911112222"); type("Nome", "Ana Teste"); type("Rua", "Rua B"); type("Número", "10"); type("Bairro", "Centro"); };

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  state.routes = [];
  state.pix = true;
  state.preview = { totalCents: 5100, deliveryFeeCents: 500, discountCents: 0 };
});
afterEach(() => { cleanup(); create.mockReset(); });

describe("dados e pagamento", () => {
  it("entrega em dinheiro com troco: o pedido leva os dados, o endereço e a cidade do restaurante", () => {
    render(createElement(Checkout));
    fill();
    click("Pôr complemento ou ponto de referência");
    type("Ponto de referência", "perto da praça");
    click("Dinheiro");
    type("Troco para quanto?", "100,00");
    fireEvent.submit(confirm().form!);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]![0]).toMatchObject({
      items: [{ productId: 7, quantity: 2, addonOptionIds: [70], note: "sem cebola" }],
      fulfillmentType: "DELIVERY", paymentMethod: "CASH", changeForCents: 10000,
      customer: { phone: "88911112222", name: "Ana Teste" },
      address: { street: "Rua B", number: "10", neighborhood: "Centro", city: "Croatá", state: "CE", reference: "perto da praça", complement: "", postalCode: "" },
    });
  });

  it("retirada não pede nem envia endereço", () => {
    render(createElement(Checkout));
    click("Retirar no balcão");
    expect(screen.queryByLabelText("Rua")).toBeNull();
    type("Telefone", "88911112222");
    type("Nome", "Ana Teste");
    click("Cartão no balcão");
    fireEvent.submit(confirm().form!);
    expect(create.mock.calls[0]![0]).toMatchObject({ fulfillmentType: "PICKUP", paymentMethod: "CARD_ON_DELIVERY", address: undefined, deliveryRouteId: undefined });
  });

  it("Pix automático só segue com o CPF completo", () => {
    render(createElement(Checkout));
    fill();
    expect(confirm().disabled).toBe(true);
    expect(screen.getByText("Falta o CPF de quem vai pagar o Pix.")).toBeTruthy();
    type("CPF de quem vai pagar", "12345678909");
    expect(confirm().disabled).toBe(false);
  });

  it("troco menor que o total trava o botão e explica", () => {
    render(createElement(Checkout));
    fill();
    click("Dinheiro");
    type("Troco para quanto?", "10");
    expect(screen.getByRole("alert").textContent).toContain("igual ou maior que o total");
    expect(confirm().disabled).toBe(true);
    fireEvent.submit(confirm().form!);
    expect(create).not.toHaveBeenCalled();
  });

  it("sem Pix disponível, passa para dinheiro em vez de deixar o Pix marcado", async () => {
    state.pix = false;
    render(createElement(Checkout));
    await waitFor(() => expect(screen.getByRole("button", { name: "Dinheiro" }).getAttribute("aria-pressed")).toBe("true"));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Pix/ }).disabled).toBe(true);
  });

  it("com áreas de entrega, acha pelo bairro; bairro desconhecido abre a lista e a escolha vai no pedido", async () => {
    state.routes = [route, { ...route, id: 6, name: "Alto da Serra", deliveryFeeCents: 900 }];
    render(createElement(Checkout));
    click("Dinheiro");
    fill();
    expect(await screen.findByText("Centro", { selector: "strong" })).toBeTruthy();
    type("Bairro", "Zzzzzz");
    expect(confirm().disabled).toBe(true);
    click(/Alto da Serra/);
    expect(confirm().disabled).toBe(false);
    fireEvent.submit(confirm().form!);
    expect(create.mock.calls[0]![0]).toMatchObject({ deliveryRouteId: 6, address: { neighborhood: "Alto da Serra" } });
  });

  it("a cidade aparece pronta e pode ser mudada sem o campo sumir enquanto digita", () => {
    render(createElement(Checkout));
    expect(screen.queryByLabelText("Cidade")).toBeNull();
    click("Mudar cidade");
    type("Cidade", "Tianguá");
    type("Cidade", "Croatá");
    expect((screen.getByLabelText("Cidade") as HTMLInputElement).value).toBe("Croatá");
  });

  it("cliente conhecido: pergunta antes de preencher, e trava até responder", () => {
    saveCustomer({ phone: "88911112222", name: "Ana Teste", address: { postalCode: "", street: "Rua Salva", number: "9", complement: "Casa 2", neighborhood: "Centro", city: "Croatá", state: "CE", reference: "" } });
    render(createElement(Checkout));
    click("Dinheiro");
    type("Telefone", "88911112222");
    expect((screen.getByLabelText("Nome") as HTMLInputElement).value).toBe("");
    expect(confirm().disabled).toBe(true);
    click("Sim, sou eu");
    expect((screen.getByLabelText("Rua") as HTMLInputElement).value).toBe("Rua Salva");
    expect((screen.getByLabelText("Complemento") as HTMLInputElement).value).toBe("Casa 2");
    expect(confirm().disabled).toBe(false);
  });
});
