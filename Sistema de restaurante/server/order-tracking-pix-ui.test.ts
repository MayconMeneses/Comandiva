// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Acompanhar o pedido: a etapa certa em cada forma de receber, e o Pix sempre fácil de copiar e nunca de pedido encerrado. */
const { track, pix, copy } = vi.hoisted(() => ({ track: { data: undefined as unknown, error: null as unknown, isFetching: false }, pix: vi.fn(), copy: vi.fn(async () => true) }));
vi.mock("@/components/WhatsAppButton", () => ({ whatsAppHref: () => null }));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: copy }));
vi.mock("qrcode", () => ({ default: { toDataURL: async () => "data:image/png;base64,AA" } }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  order: { track: { useQuery: () => ({ ...track, refetch: vi.fn() }) }, createPixPayment: { useMutation: () => ({ isPending: false, error: null, mutate: pix }) } },
  catalog: { settings: { useQuery: () => ({ data: undefined }) } },
} }));

import OrderTracking from "../client/src/pages/OrderTracking";

const order = (extra = {}) => ({ id: 1, status: "PREPARING", fulfillmentType: "DELIVERY", createdAt: 1, full: true, totalCents: 4500, items: [{ id: 1, quantity: 2, productName: "X-Burguer", lineTotalCents: 4000 }], history: [{ id: 1, status: "PENDING", createdAt: 1 }, { id: 2, status: "PREPARING", createdAt: 2 }], pixCharge: null, pixManual: null, regeneratePixCode: null, pixExpired: false, ...extra });
const now = () => document.querySelector("[aria-current=step]")!.textContent;

beforeEach(() => { window.scrollTo = vi.fn(); window.localStorage.clear(); track.error = null; track.isFetching = false; track.data = [order()]; window.history.replaceState(null, "", "/acompanhar?telefone=88911112222"); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("etapas do pedido", () => {
  it.each([
    ["PENDING", "DELIVERY", "Pedido recebido"], ["ACCEPTED", "DELIVERY", "Pedido aceito"], ["PREPARING", "DELIVERY", "Fazendo sua comida"], ["OUT_FOR_DELIVERY", "DELIVERY", "Saiu para entrega"],
    ["READY_FOR_PICKUP", "PICKUP", "Pronto para retirada"], ["READY_FOR_PICKUP", "DINE_IN", "Pronto"], ["COMPLETED", "DELIVERY", "Chegou"],
  ])("%s em %s mostra %s", (status, fulfillmentType, label) => {
    track.data = [order({ status, fulfillmentType })];
    render(createElement(OrderTracking));
    expect(now()).toContain(label);
    expect(screen.getByRole("heading", { name: label })).toBeTruthy();
  });

  it("cancelado não mostra etapas", () => {
    track.data = [order({ status: "CANCELLED" })];
    render(createElement(OrderTracking));
    expect(screen.getByText("Pedido cancelado")).toBeTruthy();
    expect(document.querySelector(".sf-steps")).toBeNull();
  });

  it("com mais de um pedido, deixa escolher", () => {
    track.data = [order(), order({ id: 2, status: "OUT_FOR_DELIVERY" })];
    render(createElement(OrderTracking));
    fireEvent.click(screen.getByRole("button", { name: /Saiu para entrega/ }));
    expect(now()).toContain("Saiu para entrega");
  });
});

describe("Pix", () => {
  it("copia o código inteiro e diz o que fazer em seguida", async () => {
    track.data = [order({ pixCharge: { pixCopyPaste: "000201PIXCODIGO", expiresAt: Date.now() + 600000 } })];
    render(createElement(OrderTracking));
    fireEvent.click(screen.getByRole("button", { name: "Copiar código Pix" }));
    expect(copy).toHaveBeenCalledWith("000201PIXCODIGO");
    expect(await screen.findByText(/abra o aplicativo do seu banco/)).toBeTruthy();
    expect(await screen.findByAltText("QR Code Pix")).toBeTruthy();
  });

  it("Pix pela chave mostra a chave e o valor", () => {
    track.data = [order({ pixManual: { key: "chave@exemplo", qrCodeUrl: null } })];
    render(createElement(OrderTracking));
    expect(screen.getByText("chave@exemplo")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copiar chave Pix" }));
    expect(copy).toHaveBeenCalledWith("chave@exemplo");
  });

  it("vencido pede o CPF completo e gera outro para o mesmo pedido, sem mostrar o antigo", () => {
    track.data = [order({ pixCharge: { pixCopyPaste: "ANTIGO", expiresAt: 1 }, regeneratePixCode: "ABC123", pixExpired: true })];
    render(createElement(OrderTracking));
    expect(screen.queryByText("ANTIGO")).toBeNull();
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Gerar novo Pix" });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("CPF de quem vai pagar"), { target: { value: "123.456.789-09" } });
    fireEvent.click(button);
    expect(pix).toHaveBeenCalledWith({ publicCode: "ABC123", customerPhone: "88911112222", payerCpf: "12345678909" });
  });

  it("pedido que terminou some da tela, junto com o Pix que ainda estava nela", () => {
    track.data = [order({ pixCharge: { pixCopyPaste: "000201PIXCODIGO", expiresAt: Date.now() + 600000 } })];
    track.error = { message: "Não encontramos", data: { code: "NOT_FOUND" } };
    track.isFetching = true;
    render(createElement(OrderTracking));
    expect(screen.getByText(/não está mais em andamento/)).toBeTruthy();
    expect(screen.queryByText("000201PIXCODIGO")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Procurando/)).toBeNull();
    // Outro telefone é outra consulta: começa sem dados nem erro.
    Object.assign(track, { data: undefined, error: null, isFetching: false });
    fireEvent.click(screen.getByRole("button", { name: "Buscar outro telefone" }));
    expect((screen.getByLabelText("Telefone usado no pedido") as HTMLInputElement).value).toBe("");
  });

  it("trocar de pedido não deixa o aviso de copiado do Pix anterior", async () => {
    const charge = (code: string) => ({ pixCharge: { pixCopyPaste: code, expiresAt: Date.now() + 600000 } });
    track.data = [order(charge("PIX-A")), order({ id: 2, status: "OUT_FOR_DELIVERY", ...charge("PIX-B") })];
    render(createElement(OrderTracking));
    fireEvent.click(screen.getByRole("button", { name: "Copiar código Pix" }));
    expect(await screen.findByText("Copiado")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Saiu para entrega/ }));
    expect(screen.queryByText("Copiado")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copiar código Pix" }));
    expect(copy).toHaveBeenLastCalledWith("PIX-B");
  });
});

describe("busca pelo telefone", () => {
  it("telefone incompleto explica o erro", async () => {
    track.data = undefined;
    window.history.replaceState(null, "", "/acompanhar");
    render(createElement(OrderTracking));
    fireEvent.change(screen.getByLabelText("Telefone usado no pedido"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "Buscar pedido" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("telefone válido"));
  });
});
