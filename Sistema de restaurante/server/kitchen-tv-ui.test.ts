// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Fake = ReturnType<typeof vi.fn>;
const api = vi.hoisted(() => ({
  connect: null as unknown as Fake, requestCode: null as unknown as Fake, pairingStatus: null as unknown as Fake, markReady: null as unknown as Fake, undoReady: null as unknown as Fake,
  queue: {} as Record<string, unknown>,
}));
vi.mock("@/lib/trpc", () => {
  const useCall = (name: "connect" | "requestCode" | "pairingStatus") => () => ({ mutateAsync: api[name] });
  const useAction = (name: "markReady" | "undoReady") => () => ({ mutate: api[name], isPaused: false, isPending: false, failureCount: 0 });
  return { trpc: {
    useUtils: () => ({ kitchenDevice: { queue: { invalidate: vi.fn() } } }),
    catalog: { settings: { useQuery: () => ({ data: undefined }) } },
    kitchenDevice: { connect: { useMutation: useCall("connect") }, requestCode: { useMutation: useCall("requestCode") }, pairingStatus: { useMutation: useCall("pairingStatus") }, markReady: { useMutation: useAction("markReady") }, undoReady: { useMutation: useAction("undoReady") }, queue: { useQuery: () => api.queue } },
  } };
});

import { countPages } from "../client/src/hooks/useTvPages";
import KitchenTv from "../client/src/pages/KitchenTv";

const now = Date.now();
const order = (id: number, over = {}) => ({ id, customerName: "Ana", fulfillmentType: "PICKUP", tableLabel: null, status: "PREPARING", createdAt: now, acceptedAt: now, preparingAt: now, readyAt: null, customerNote: null, items: [{ id, productName: "X-Teste", quantity: 1, note: null, addons: [] }], ...over });
const ok = (orders: unknown[]) => ({ data: { orders, recentCancellations: [] }, isSuccess: true, isError: false, error: null, dataUpdatedAt: Date.now(), errorUpdatedAt: 0 });
const failed = (code: string | undefined, previous = ok([])) => ({ ...previous, isSuccess: false, isError: true, error: { message: "Recusado.", data: code ? { code } : undefined }, errorUpdatedAt: Date.now() });
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const key = (value: string, code = `Numpad${value}`) => act(() => { fireEvent.keyDown(window, { key: value, code }); });

describe("TV da cozinha (/cozinha/tv)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.connect = vi.fn(async () => ({ state: "pair", revoked: false }));
    api.requestCode = vi.fn(async () => ({ code: "ABCD2345", expiresInMs: 600_000 }));
    api.pairingStatus = vi.fn(async () => ({ status: "none" }));
    api.markReady = vi.fn(); api.undoReady = vi.fn();
    api.queue = ok([]);
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  const open = async () => { const view = render(createElement(KitchenTv)); await tick(); await tick(); return view; };

  it("aparelho novo: mostra o código e onde autorizar, e abre a fila sozinha quando aprovado", async () => {
    await open();
    expect(screen.getByText("ABCD-2345")).toBeTruthy();
    expect(screen.getByText("Comandiva Master")).toBeTruthy();
    expect(screen.getByText("10:00")).toBeTruthy();
    api.pairingStatus.mockResolvedValue({ status: "approved" });
    api.connect.mockResolvedValue({ state: "active", deviceName: "TV Chapa" });
    api.queue = ok([order(12)]);
    await tick(4_000); await tick();
    expect(screen.getByText("TV Chapa")).toBeTruthy();
    expect(screen.getByLabelText("Número 12")).toBeTruthy();
  });

  it("recarregou depois de aprovado: entra sem gastar outro código", async () => {
    api.pairingStatus.mockResolvedValue({ status: "approved" });
    await open();
    expect(api.requestCode).not.toHaveBeenCalled();
    expect(api.connect).toHaveBeenCalledTimes(2);
  });

  it("código vencido ou recusado: avisa e só gera outro quando a pessoa pede", async () => {
    await open();
    api.pairingStatus.mockResolvedValue({ status: "expired" });
    await tick(4_000);
    expect(screen.getByText("O código venceu")).toBeTruthy();
    await tick(60_000);
    expect(api.requestCode).toHaveBeenCalledTimes(1);
    const again = screen.getByRole("button", { name: "Gerar outro código" });
    expect(document.activeElement).toBe(again);
    act(() => again.click()); await tick();
    api.pairingStatus.mockResolvedValue({ status: "rejected" });
    await tick(4_000);
    expect(screen.getByText("A autorização foi recusada")).toBeTruthy();
  });

  it("queda de rede ao abrir não vira desvinculado: tenta de novo até voltar", async () => {
    api.connect.mockRejectedValue(new Error("Failed to fetch"));
    await open();
    expect(screen.getByText("Sem conexão com o servidor")).toBeTruthy();
    expect(api.requestCode).not.toHaveBeenCalled();
    api.connect.mockResolvedValue({ state: "active", deviceName: "TV" });
    await tick(5_000);
    expect(screen.getByText("Nenhum pedido na fila agora.")).toBeTruthy();
  });

  it("renova o acesso sozinha antes de vencer, sem sair da fila", async () => {
    api.connect.mockResolvedValue({ state: "active", deviceName: "TV" });
    await open();
    await tick(15 * 60_000);
    expect(api.connect.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("digitar mostra pedido, estado e ação; só o Enter confirma, e pedido novo não atrapalha", async () => {
    api.connect.mockResolvedValue({ state: "active", deviceName: "TV" });
    api.queue = ok([order(12)]);
    const view = await open();
    key("1"); key("2");
    expect(screen.getByRole("status").textContent).toContain("Ana · Em preparo · Enter marca como pronto");
    expect(api.markReady).not.toHaveBeenCalled();
    // Chega pedido e cai a rede no meio da digitação.
    api.queue = ok([order(12), order(13)]); view.rerender(createElement(KitchenTv));
    api.queue = failed(undefined, ok([order(12), order(13)])); view.rerender(createElement(KitchenTv));
    expect(screen.getByRole("status").textContent).toContain("12");
    expect(screen.getByRole("alert").textContent).toContain("Sem conexão");
    key("Enter", "NumpadEnter");
    expect(api.markReady).toHaveBeenCalledExactlyOnceWith({ orderId: 12 });
    key("9"); key("Enter", "NumpadEnter");
    expect(screen.getByRole("status").textContent).toContain("O pedido 9 não está na fila");
    expect(api.markReady).toHaveBeenCalledTimes(1);
  });

  it("revogada em uso: apaga a fila da tela e volta para o código", async () => {
    api.connect.mockResolvedValue({ state: "active", deviceName: "TV" });
    api.queue = ok([order(12)]);
    const view = await open();
    api.connect.mockResolvedValue({ state: "pair", revoked: true });
    api.queue = failed("UNAUTHORIZED", ok([order(12)]));
    view.rerender(createElement(KitchenTv)); await tick(); await tick();
    expect(screen.queryByLabelText("Número 12")).toBeNull();
    expect(screen.getByText("O acesso desta TV foi retirado")).toBeTruthy();
  });

  it("TV não liberada: esconde os pedidos e explica, sem pedir código", async () => {
    api.connect.mockResolvedValue({ state: "active", deviceName: "TV" });
    api.queue = failed("PRECONDITION_FAILED", ok([order(12)]));
    await open();
    expect(screen.getByText("TV da cozinha não liberada")).toBeTruthy();
    expect(screen.queryByLabelText("Número 12")).toBeNull();
    expect(api.requestCode).not.toHaveBeenCalled();
  });

  it("REGRESSÃO: a fila que aparece depois de vazia volta a ser medida quando a tela ou a letra muda", async () => {
    const watched = new Set<Element>();
    let resized = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { resized = callback; } observe(element: Element) { watched.add(element); } disconnect() { watched.clear(); } });
    const width = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
    const content = vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(1000);
    try {
      api.connect = vi.fn(async () => ({ state: "ready", deviceName: "TV", expiresInMs: 900_000 }));
      const view = await open();
      api.queue = ok([order(2101), order(2102)]);
      view.rerender(createElement(KitchenTv)); await tick();
      expect(watched.size).toBe(3); // o quadro e os dois cartões
      expect(screen.queryByText(/Página 1 de/)).toBeNull();
      content.mockReturnValue(2000);
      act(() => resized());
      expect(screen.getByText(/Página 1 de 2/)).toBeTruthy();
    } finally { width.mockRestore(); content.mockRestore(); vi.unstubAllGlobals(); }
  });

  it("conta as páginas da fila", () => {
    expect(countPages(0, 0, 16)).toBe(1);
    expect(countPages(1000, 1000, 16)).toBe(1);
    expect(countPages(1016 + 320, 1000, 16)).toBe(2);
    expect(countPages(2016, 1000, 16)).toBe(2);
    expect(countPages(2016 + 16 + 320, 1000, 16)).toBe(3);
  });
});
