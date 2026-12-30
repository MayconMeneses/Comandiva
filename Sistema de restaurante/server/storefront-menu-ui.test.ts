// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** O caminho do cliente no cardápio: escolher a categoria pela foto, pôr no pedido, montar o prato e conferir o total. */
const { navigate, state } = vi.hoisted(() => ({ navigate: vi.fn(), state: { categories: [] as unknown[], promotions: [] as unknown[], settings: {} as Record<string, unknown> } }));
const product = (id: number, name: string, priceCents: number, extra = {}) => ({ id, name, description: `${name} da casa`, priceCents, imageUrl: `/${id}.webp`, available: true, addonGroups: [], ...extra });
const option = (id: number, name: string, priceCents = 0) => ({ id, name, priceCents, available: true });
const pizza = product(3, "Pizza Calabresa", 3000, { addonGroups: [
  { id: 10, name: "Tamanho", minSelections: 1, maxSelections: 1, options: [option(100, "Grande", 1500), option(101, "Média", 500)] },
  { id: 11, name: "Adicionais", minSelections: 0, maxSelections: 4, options: [option(110, "Queijo", 300), option(111, "Bacon", 400), option(112, "Milho", 200), option(113, "Azeitona", 100)] },
] });

vi.mock("wouter", () => ({ useLocation: () => ["/", navigate] }));
vi.mock("@/lib/trpc", () => {
  const query = (read: () => unknown) => ({ useQuery: () => ({ data: read(), isLoading: false, error: null }) });
  return { trpc: { catalog: { settings: query(() => state.settings), list: query(() => state.categories), promotions: query(() => state.promotions), events: query(() => [{ id: 1, title: "Forró ao vivo", description: "A partir das 20h", imageUrl: null, eventDate: "Sexta" }]) } } };
});

import { CartProvider } from "../client/src/contexts/CartContext";
import Home from "../client/src/pages/Home";

const open = () => render(createElement(CartProvider, null, createElement(Home)));
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const total = () => screen.getByRole("button", { name: /Ver pedido/ }).textContent!.replace(/\s/g, " ");

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  window.history.replaceState(null, "");
  state.settings = { isAcceptingOrders: true, openingHours: "18h às 23h", deliveryFeeCents: 500, minimumOrderCents: 3000, phone: "88999990000", estimatedDeliveryMin: 30, estimatedDeliveryMax: 45 };
  state.categories = [{ id: 1, name: "Lanches", description: null, imageUrl: "/c1.webp", products: [product(1, "X-Burguer", 2000), product(2, "X-Bacon", 2500)] }, { id: 2, name: "Pizzas", description: null, imageUrl: null, products: [pizza] }];
  state.promotions = [];
});
afterEach(() => { cleanup(); navigate.mockReset(); });

describe("início e categorias", () => {
  it("começa pelas fotos das categorias e só mostra os pratos da que foi tocada", () => {
    open();
    expect(screen.getByRole("heading", { name: "O que você quer hoje?" })).toBeTruthy();
    expect(screen.queryByText("X-Burguer")).toBeNull();
    click("Lanches");
    expect(screen.getByRole("button", { name: "X-Burguer" })).toBeTruthy();
    expect(screen.queryByText("Pizza Calabresa")).toBeNull();
    click(/Ver Pizzas/);
    expect(screen.getByRole("button", { name: "Pizza Calabresa" })).toBeTruthy();
    expect(screen.queryByText("X-Burguer")).toBeNull();
  });

  it("o voltar do celular fecha a folha primeiro e depois volta ao início", async () => {
    open();
    click("Lanches");
    click("X-Burguer");
    expect(screen.getByRole("dialog", { name: "X-Burguer" })).toBeTruthy();
    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "X-Bacon" })).toBeTruthy();
    window.history.back();
    await waitFor(() => expect(screen.getByRole("heading", { name: "O que você quer hoje?" })).toBeTruthy());
  });

  it("avisa quando os pedidos estão pausados e quando não há nada aberto", () => {
    state.settings.isAcceptingOrders = false;
    open();
    expect(screen.getByText(/não estamos recebendo novos pedidos/)).toBeTruthy();
    cleanup();
    state.categories = [];
    open();
    expect(screen.getByText("Fechado agora")).toBeTruthy();
    expect(screen.getByText(/Estamos fechados/)).toBeTruthy();
  });

  it("mostra promoção com o preço cheio riscado, e o evento abre em detalhe", () => {
    state.promotions = [{ id: 9, title: "Dupla", description: null, promoPriceCents: 4000, validDays: "Terça", products: [{ ...product(1, "X-Burguer", 2000), addonGroups: [] }, { ...product(2, "X-Bacon", 2500), addonGroups: [] }] }];
    open();
    const card = screen.getByRole("button", { name: "Dupla" }).closest("article")!;
    expect(card.textContent!.replace(/\s/g, " ")).toContain("R$ 45,00R$ 40,00");
    click("Forró ao vivo");
    expect(within(screen.getByRole("dialog", { name: "Forró ao vivo" })).getByText("A partir das 20h")).toBeTruthy();
  });
});

describe("combos", () => {
  const combo = () => { state.promotions = [{ id: 9, title: "Combo da noite", description: null, promoPriceCents: 4500, validDays: null, products: [{ ...product(1, "X-Burguer", 2000), addonGroups: [] }, { ...pizza, addonGroups: [{ id: 10, minSelections: 1, promotionDefault: null }] }] }]; };

  it("mostra o que vem antes de adicionar, e pergunta a escolha obrigatória do item que precisa", async () => {
    combo();
    open();
    click("Combo da noite");
    const sheet = within(screen.getByRole("dialog", { name: "Combo da noite" }));
    expect(sheet.getByText("X-Burguer")).toBeTruthy();
    expect(sheet.getByText("Pizza Calabresa")).toBeTruthy();
    expect(screen.queryByText("Ver pedido")).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: /Adicionar/ }));
    const choice = within(screen.getByRole("dialog", { name: "Pizza Calabresa" }));
    fireEvent.click(choice.getByRole("radio", { name: /Média/ }));
    fireEvent.click(choice.getByRole("button", { name: /^Adicionar/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: /Ver pedido/ }).textContent).toContain("2");
  });

  it("o voltar no meio do combo fecha a folha e continua na loja", async () => {
    combo();
    open();
    click("Combo da noite");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Adicionar/ }));
    expect(screen.getByRole("dialog", { name: "Pizza Calabresa" })).toBeTruthy();
    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("heading", { name: "O que você quer hoje?" })).toBeTruthy();
    expect(window.history.state?.menuSheet).toBeUndefined();
  });
});

describe("produto e pedido", () => {
  it("o + põe direto no pedido quando não há escolha obrigatória", () => {
    open();
    click("Lanches");
    expect(screen.queryByRole("button", { name: /Ver pedido/ })).toBeNull();
    click("Adicionar X-Burguer");
    click("Adicionar X-Burguer, 1 no pedido");
    expect(total()).toContain("R$ 40,00");
    expect(screen.getByText("X-Burguer no pedido")).toBeTruthy();
  });

  it("com escolha obrigatória, o preço é o menor possível e o + abre o prato em vez de adivinhar", () => {
    open();
    click("Pizzas");
    expect(screen.getByText("a partir de").parentElement!.textContent!.replace(/\s/g, " ")).toBe("a partir deR$ 35,00");
    click("Adicionar Pizza Calabresa");
    const sheet = within(screen.getByRole("dialog", { name: "Pizza Calabresa" }));
    fireEvent.click(sheet.getByRole("button", { name: /Escolha: Tamanho/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(sheet.getByRole("radio", { name: /Grande/ }));
    expect(sheet.queryByRole("checkbox", { name: /Azeitona/ })).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Mais opções" }));
    fireEvent.click(sheet.getByRole("checkbox", { name: /Azeitona/ }));
    fireEvent.click(sheet.getByRole("button", { name: "Aumentar quantidade" }));
    fireEvent.click(sheet.getByRole("button", { name: /Adicionar/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(total()).toContain("R$ 92,00");
  });

  it("o pedido mostra total, entrega à parte e quanto falta para o mínimo, deixa mudar o item e segue para o checkout", () => {
    open();
    click("Lanches");
    click("Adicionar X-Burguer");
    click(/Ver pedido/);
    const sheet = screen.getByRole("dialog", { name: "Seu pedido" });
    const text = sheet.textContent!.replace(/\s/g, " ");
    expect(text).toContain("mais R$ 5,00 se for entrega");
    expect(text).toContain("Faltam R$ 10,00");
    fireEvent.click(within(sheet).getByRole("button", { name: "Mudar X-Burguer" }));
    const editor = within(screen.getByRole("dialog", { name: "X-Burguer" }));
    fireEvent.click(editor.getByRole("button", { name: "Escrever observação" }));
    fireEvent.change(editor.getByLabelText("Observação"), { target: { value: "sem cebola" } });
    fireEvent.click(editor.getByRole("button", { name: /Salvar/ }));
    click(/Ver pedido/);
    expect(screen.getByText("“sem cebola”")).toBeTruthy();
    click("Continuar");
    expect(navigate).toHaveBeenCalledWith("/checkout");
  });

  it("a busca acha sem acento e por ingrediente", () => {
    open();
    click("Buscar");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "calabrésa" } });
    click(/Pizza Calabresa/);
    expect(screen.getByRole("dialog", { name: "Pizza Calabresa" })).toBeTruthy();
  });
});

describe("lua e sol", () => {
  it("começa escuro, troca para claro e lembra a escolha", () => {
    const view = open();
    const tema = () => view.container.querySelector(".sf")!.getAttribute("data-tema");
    expect(tema()).toBe("dark");
    click("Modo claro");
    expect(tema()).toBe("light");
    expect(screen.getByRole("button", { name: "Modo claro" }).getAttribute("aria-pressed")).toBe("true");
    expect(window.localStorage.getItem("menu-theme")).toBe("light");
  });
});
