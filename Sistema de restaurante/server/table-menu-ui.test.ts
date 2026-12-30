// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A mesa pelo QR Code: entrar, escolher, enviar para a cozinha, ver em que ponto está, chamar o garçom e pedir a conta. */
const h = vi.hoisted(() => ({ round: vi.fn(), waiter: vi.fn(), bill: vi.fn(), roundOptions: {} as { onSuccess?: () => void }, table: {} as Record<string, unknown>, promotions: [] as unknown[], accepting: true }));
const menu = [{ id: 1, name: "Lanches", description: null, imageUrl: null, products: [
  { id: 1, name: "X-Burguer", description: null, priceCents: 2000, imageUrl: null, available: true, addonGroups: [] },
  { id: 2, name: "X-Bacon", description: null, priceCents: 2500, imageUrl: null, available: true, addonGroups: [{ id: 9, name: "Ponto", minSelections: 1, maxSelections: 1, options: [{ id: 90, name: "Bem passada", priceCents: 300, available: true }] }] },
] }];
vi.mock("wouter", () => ({ useLocation: () => ["/", vi.fn()], useRoute: () => [true, { token: "mesa-1" }] }));
vi.mock("@/lib/trpc", () => {
  const query = (read: () => unknown) => ({ useQuery: () => ({ data: read(), isLoading: false, error: null }) });
  const mutation = (mutate: unknown, options?: object) => ({ isPending: false, isPaused: false, failureCount: 0, error: null, mutate, ...options });
  return { trpc: {
    useUtils: () => ({ table: { resolve: { invalidate: vi.fn() } } }),
    catalog: { settings: query(() => ({ isAcceptingOrders: h.accepting })), list: query(() => menu), promotions: query(() => h.promotions), events: query(() => []) },
    table: { resolve: query(() => h.table), addRound: { useMutation: (options: object) => { h.roundOptions = options; return mutation(h.round); } }, requestBill: { useMutation: () => mutation(h.bill) }, callWaiter: { useMutation: () => mutation(h.waiter) } },
  } };
});

import TableSession from "../client/src/pages/TableSession";

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const enter = () => { render(createElement(TableSession)); click("Ver cardápio e pedir"); };
const text = (element: Element) => element.textContent!.replace(/\s/g, " ");

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  window.history.replaceState(null, "");
  h.promotions = [];
  h.accepting = true;
  h.table = { table: { id: 1, label: "Mesa 7", sector: "Varanda" }, session: null, orders: [], totalCents: 0, balanceDueCents: 0, waiterRequested: false };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("entrada da mesa", () => {
  it("mostra a mesa e as três ações; a conta só depois do primeiro pedido", () => {
    render(createElement(TableSession));
    expect(screen.getByRole("heading", { name: "Mesa 7" })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Pedir a conta/ }).disabled).toBe(true);
    click("Chamar garçom");
    expect(h.waiter).toHaveBeenCalledWith({ token: "mesa-1" });
  });

  it("não deixa chamar de novo o garçom nem pedir a conta duas vezes", () => {
    h.table = { ...h.table, waiterRequested: true, session: { status: "AWAITING_PAYMENT" } };
    render(createElement(TableSession));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Garçom já chamado" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Conta já solicitada" }).disabled).toBe(true);
  });
});

describe("pedido da mesa", () => {
  it("envia para a cozinha o que foi escolhido, com adicionais, e mostra a conta em seguida", async () => {
    enter();
    click("Lanches");
    click("Adicionar X-Burguer");
    click("Adicionar X-Bacon");
    fireEvent.click(within(screen.getByRole("dialog", { name: "X-Bacon" })).getByText("Bem passada"));
    click(/^Adicionar(?! X)/);
    // A folha fecha pelo histórico: espera o "voltar" terminar.
    await waitFor(() => expect(window.history.state?.menuSheet).toBeUndefined());
    click(/Ver pedido/);
    const cart = screen.getByRole("dialog", { name: "Seu pedido" });
    expect(text(cart)).toContain("R$ 48,00");
    expect(cart.textContent).not.toMatch(/entrega|mínimo/);
    click("Enviar para a cozinha");
    expect(h.round).toHaveBeenCalledTimes(1);
    expect(h.round.mock.calls[0]![0]).toMatchObject({ token: "mesa-1", items: [{ productId: 1, quantity: 1, addonOptionIds: [] }, { productId: 2, quantity: 1, addonOptionIds: [90] }], operationId: expect.any(String) });
    h.roundOptions.onSuccess!();
    expect(await screen.findByRole("dialog", { name: "Conta da mesa" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ver pedido/, hidden: true })).toBeNull();
  });

  it("o total já vem com o desconto da promoção, como o servidor cobra", () => {
    h.promotions = [{ id: 5, title: "Burguer do dia", description: null, validDays: null, promoPriceCents: 1500, products: [{ id: 1, name: "X-Burguer", priceCents: 2000, imageUrl: null }] }];
    enter();
    click("Lanches");
    click("Adicionar X-Burguer");
    expect(text(screen.getByRole("button", { name: /Ver pedido/ }))).toContain("R$ 15,00");
  });

  it("o voltar do celular vai do cardápio para a entrada da mesa", async () => {
    enter();
    click("Lanches");
    window.history.back();
    await waitFor(() => expect(screen.getByRole("button", { name: "Lanches" })).toBeTruthy());
    window.history.back();
    await waitFor(() => expect(screen.getByRole("button", { name: "Ver cardápio e pedir" })).toBeTruthy());
  });

  it("avisa quando a casa não está recebendo pedidos", () => {
    h.accepting = false;
    enter();
    expect(screen.getByText(/não estamos recebendo novos pedidos/)).toBeTruthy();
  });
});

describe("conta da mesa", () => {
  it("lista cada envio com a situação, desconta o que já foi pago e pede a conta", () => {
    h.table = { ...h.table, session: { status: "OPEN" }, totalCents: 7000, balanceDueCents: 4000, orders: [
      { id: 1, status: "COMPLETED", totalCents: 3000, items: [{ id: 1, productName: "X-Burguer", quantity: 2 }] },
      { id: 2, status: "PREPARING", totalCents: 4000, items: [{ id: 2, productName: "Suco", quantity: 1 }] },
    ] };
    enter();
    click("Conta");
    const bill = text(screen.getByRole("dialog", { name: "Conta da mesa" }));
    for (const part of ["Servido", "2x X-Burguer", "Fazendo", "Já pagoR$ 30,00", "Falta pagarR$ 40,00"]) expect(bill).toContain(part);
    click("Pedir a conta");
    expect(h.bill).toHaveBeenCalledWith({ token: "mesa-1" });
  });

  it("dentro do cardápio, o garçom é chamado pela aba Garçom", () => {
    enter();
    click("Garçom");
    expect(h.waiter).not.toHaveBeenCalled();
    click("Chamar garçom");
    expect(h.waiter).toHaveBeenCalledWith({ token: "mesa-1" });
  });
});
