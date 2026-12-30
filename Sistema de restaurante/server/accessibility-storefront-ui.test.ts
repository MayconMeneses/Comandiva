// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Leitor de tela e teclado na vitrine, na mesa e no checkout: botões só com ícone têm nome, a sacola é um diálogo (Esc
 * e foco), as escolhas dizem qual está marcada, os erros são anunciados e o cinza de texto tem contraste.
 */
const item = { id: "i1", productId: 1, name: "X-Burguer", basePriceCents: 2000, quantity: 2, addons: [] };

vi.mock("@/contexts/CartContext", () => ({
  CartProvider: ({ children }: { children: unknown }) => children,
  useCart: () => ({ items: [item], itemCount: 2, subtotalCents: 4000, addItem: vi.fn(), updateItem: vi.fn(), updateQuantity: vi.fn(), removeItem: vi.fn(), clearCart: vi.fn() }),
}));
vi.mock("@/hooks/useCartDiscount", () => ({ useCartDiscount: () => ({ discountCents: 0, discountOf: () => 0 }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/", vi.fn()], useRoute: () => [true, { token: "mesa-1" }] }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("@/components/ThemeSwitcher", () => ({ default: () => null }));
vi.mock("@/components/CategoryRail", () => ({ default: () => null }));
vi.mock("@/components/PromotionStrip", () => ({ default: () => null }));
vi.mock("@/components/WhatsAppButton", () => ({ default: () => null, whatsAppHref: () => null }));
vi.mock("@/lib/trpc", () => {
  const query = (data?: unknown) => ({ useQuery: () => ({ data, isLoading: false, error: null }) });
  const mutation = { useMutation: () => ({ isPending: false, isPaused: false, failureCount: 0, error: null, mutate: vi.fn() }) };
  return { trpc: {
    useUtils: () => ({ table: { resolve: { invalidate: vi.fn() } } }),
    catalog: { settings: query(), list: query([]), promotions: query([]), deliveryRoutes: query([]) },
    order: { paymentCapabilities: query({ pix: false, pixKey: "chave", card: true }), preview: query(), create: mutation, createCardPayment: mutation, createPixPayment: mutation },
    table: { resolve: query({ table: { label: "Mesa 1", sector: "Salão" }, waiterRequested: false, session: null, orders: [], totalCents: 0, balanceDueCents: 0 }), addRound: mutation, requestBill: mutation, callWaiter: mutation },
  } };
});

import CartSheet from "../client/src/components/storefront/CartSheet";
import ProductDialog from "../client/src/components/ProductDialog";
import Checkout from "../client/src/pages/Checkout";
import TableSession from "../client/src/pages/TableSession";

afterEach(() => cleanup());

const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

describe("sacolas como diálogo", () => {
  it("a sacola da vitrine recebe o foco, fecha com Esc e devolve o foco a quem abriu", async () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const onClose = vi.fn();
    const view = render(createElement(CartSheet, { onClose, deliveryFeeCents: 0, minimumOrderCents: 0, onEdit: vi.fn() }));
    const dialog = screen.getByRole("dialog", { name: "Seu pedido" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    escape();
    expect(onClose).toHaveBeenCalled();
    view.unmount();
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
    opener.remove();
  });

  it("a sacola da mesa também, com os botões − e + nomeados", () => {
    render(createElement(TableSession));
    fireEvent.click(screen.getByRole("button", { name: /Ver cardápio e pedir/ }));
    fireEvent.click(screen.getByRole("button", { name: "Abrir sacola" }));
    const dialog = screen.getByRole("dialog", { name: "Seu pedido" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole("button", { name: "Diminuir quantidade de X-Burguer" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Aumentar quantidade de X-Burguer" })).toBeTruthy();
    escape();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("botões e escolhas com nome e estado", () => {
  it("os botões − e + do produto têm nome", () => {
    const product = { id: 1, name: "X-Burguer", description: "", priceCents: 2000, imageUrl: null, available: true, addonGroups: [] };
    render(createElement(ProductDialog, { product: product as never, open: true, onOpenChange: vi.fn() }));
    expect(screen.getByRole("button", { name: "Diminuir quantidade" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Aumentar quantidade" })).toBeTruthy();
  });

  it("o checkout diz qual forma de receber e de pagar está escolhida", () => {
    window.scrollTo = vi.fn();
    render(createElement(Checkout));
    const pressed = (name: RegExp) => screen.getByRole("button", { name }).getAttribute("aria-pressed");
    expect([pressed(/Receber em casa/), pressed(/Retirar no balcão/)]).toEqual(["true", "false"]);
    fireEvent.click(screen.getByRole("button", { name: /Retirar no balcão/ }));
    expect([pressed(/Receber em casa/), pressed(/Retirar no balcão/)]).toEqual(["false", "true"]);
    fireEvent.click(screen.getByRole("button", { name: "Dinheiro" }));
    expect([pressed(/^Pix$/), pressed(/^Dinheiro$/)]).toEqual(["false", "true"]);
    fireEvent.change(screen.getByLabelText("Troco para quanto?"), { target: { value: "1" } });
    expect(screen.getByRole("alert").textContent).toContain("igual ou maior que o total");
  });
});

const source = (path: string) => readFileSync(resolve(import.meta.dirname, "../client/src", path), "utf8");
const screens = (readdirSync(resolve(import.meta.dirname, "../client/src"), { recursive: true }) as string[]).filter(path => path.endsWith(".tsx"));

describe("erros anunciados e contraste", () => {
  it("toda mensagem de erro de consulta ou gravação tem role=\"alert\"", () => {
    const silent = screens.flatMap(path => [...source(path).replace(/<div role="alert"[\s\S]*?<\/div>/g, "").matchAll(/<p\b[^<>]*(?:text-red-[678]00|text-\[#a43720\]|sf-alert)[^<>]*>(?=[^<]*(?:[Ee]rror\b|\.error\b|Error\b))/g)].filter(match => !match[0].includes("role=\"alert\"")).map(() => path));
    expect(silent).toEqual([]);
    expect(source("components/MutationErrorNotice.tsx")).toContain("role=\"alert\"");
  });

  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => { const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (light! + 0.05) / (dark! + 0.05); };

  it("o cinza de texto passa de 4,5:1 nos fundos claros, e na sacola escura usa o tom claro", () => {
    expect(screens.filter(path => source(path).includes("#8a7a68"))).toEqual([]);
    for (const background of ["#fffdf8", "#fbf6ee", "#f6f1e8", "#fdf1eb", "#f4faf1", "#f3eadf"]) expect(contrast("#736452", background)).toBeGreaterThanOrEqual(4.5);
    expect(source("index.css")).toContain(".mm-storefront.theme-dark .mm-cart-panel .text-\\[\\#736452\\] { color: #b9aa96; }");
    for (const background of ["#1d1511", "#2b1d16"]) expect(contrast("#b9aa96", background)).toBeGreaterThanOrEqual(4.5);
  });
});
