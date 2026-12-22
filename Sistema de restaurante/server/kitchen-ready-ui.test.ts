// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Options = { onSuccess: (result: unknown, input: { orderId: number }) => void };
const { mutations } = vi.hoisted(() => ({ mutations: {} as Record<string, { mutate: ReturnType<typeof vi.fn>; opts?: unknown }> }));

vi.mock("@/lib/trpc", () => {
  const mutation = (name: string) => {
    mutations[name] = { mutate: vi.fn() };
    return { useMutation: (opts: unknown) => { mutations[name].opts = opts; return { isPending: false, isPaused: false, failureCount: 0, error: null, mutate: mutations[name].mutate }; } };
  };
  return { trpc: {
    useUtils: () => ({ admin: { operationalSnapshot: { invalidate: vi.fn() } } }),
    catalog: { settings: { useQuery: () => ({ data: undefined }) } },
    admin: { markOrderReady: mutation("ready"), undoOrderReady: mutation("undo"), updateOrderStatus: mutation("status") },
  } };
});
vi.mock("@/lib/deviceId", () => ({ getDeviceId: () => "device-test-123" }));

import { ReadyOrdersNotice, isWaitingForAttendant } from "../client/src/components/ReadyOrdersNotice";
import { KitchenCard, type KitchenOrder } from "../client/src/components/kitchen/KitchenCard";
import { summarizeQueue } from "../client/src/components/kitchen/KitchenIndicators";
import { useKitchenReady } from "../client/src/hooks/useKitchenReady";
import { kitchenNumber } from "../shared/orderDomain";

const order = (id: number, over: Partial<KitchenOrder> = {}): KitchenOrder => ({ id, publicCode: `C-${id}`, customerName: "Ana", fulfillmentType: "DINE_IN", tableLabel: "Mesa 7", status: "PREPARING", createdAt: Date.now(), acceptedAt: null, preparingAt: null, readyAt: null, customerNote: null, items: [], ...over });

describe("pronto da cozinha", () => {
  beforeEach(() => { for (const mutation of Object.values(mutations)) mutation.mutate.mockClear(); });
  afterEach(() => cleanup());

  it("número curto: últimos três dígitos, nunca zero", () => {
    expect([kitchenNumber(7), kitchenNumber(1012), kitchenNumber(2000)]).toEqual([7, 12, 1000]);
  });

  it("digitar o número marca o pedido certo, e − desfaz o último", () => {
    const { result } = renderHook(() => useKitchenReady([order(1011), order(1012)]));
    act(() => result.current.markNumber(12));
    expect(mutations.ready.mutate).toHaveBeenCalledExactlyOnceWith({ orderId: 1012, deviceId: "device-test-123" });
    act(() => (mutations.ready.opts as Options).onSuccess({}, { orderId: 1012 }));
    expect(result.current.feedback).toMatchObject({ tone: "ok", text: "Pedido 12 (Mesa 7) pronto", canUndo: true });
    act(() => result.current.undoLast());
    expect(mutations.undo.mutate).toHaveBeenCalledWith({ orderId: 1012, deviceId: "device-test-123" });
  });

  it("REGRESSÃO: − antes da confirmação desfaz o que acabou de ser digitado, nunca o anterior", () => {
    const { result } = renderHook(() => useKitchenReady([order(11), order(12)]));
    act(() => result.current.markNumber(11));
    act(() => (mutations.ready.opts as Options).onSuccess({}, { orderId: 11 }));
    act(() => result.current.markNumber(12));
    act(() => result.current.undoLast());
    expect(mutations.undo.mutate).not.toHaveBeenCalled();
    act(() => (mutations.ready.opts as Options).onSuccess({}, { orderId: 12 }));
    expect(mutations.undo.mutate).toHaveBeenCalledExactlyOnceWith({ orderId: 12, deviceId: "device-test-123" });
  });

  it("número fora da fila ou repetido não marca nada", () => {
    const { result } = renderHook(() => useKitchenReady([order(12), order(1012)]));
    act(() => result.current.markNumber(99));
    expect(result.current.feedback).toMatchObject({ tone: "error", text: "O pedido 99 não está na fila." });
    act(() => result.current.markNumber(12));
    expect(result.current.feedback).toMatchObject({ tone: "error" });
    expect(mutations.ready.mutate).not.toHaveBeenCalled();
  });

  it("na TV o cartão não tem botão; no modo de toque tem", () => {
    const onReady = vi.fn();
    render(createElement(KitchenCard, { order: order(12) }));
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    render(createElement(KitchenCard, { order: order(12), onReady }));
    fireEvent.click(screen.getByRole("button", { name: "Pronto" }));
    expect(onReady).toHaveBeenCalled();
  });

  it("o atendente vê o texto e a ação certos por tipo de pedido", () => {
    const readyAt = Date.now();
    render(createElement(ReadyOrdersNotice, { orders: [order(1, { status: "READY_FOR_PICKUP", readyAt }), order(2, { fulfillmentType: "DELIVERY", tableLabel: null, readyAt })] }));
    expect(screen.getByText(/pronto para servir/)).toBeTruthy();
    expect(screen.getByText(/pronto, aguardando entregador/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Marcar como servido" }));
    expect(mutations.status.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: 1, status: "COMPLETED", expectedStatus: "READY_FOR_PICKUP" }));
    fireEvent.click(screen.getByRole("button", { name: "Enviar para entrega" }));
    expect(mutations.status.mutate).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: 2, status: "OUT_FOR_DELIVERY", expectedStatus: "PREPARING" }));
  });

  it("o aviso some depois de servido, enviado ou cancelado", () => {
    const readyAt = 1;
    expect(["READY_FOR_PICKUP", "PREPARING", "OUT_FOR_DELIVERY", "COMPLETED", "CANCELLED"].map(status => isWaitingForAttendant({ status, readyAt }))).toEqual([true, true, false, false, false]);
    expect(isWaitingForAttendant({ status: "PREPARING", readyAt: null })).toBe(false);
  });

  it("indicadores contam todos os pedidos, inclusive com 200 na fila", () => {
    const now = Date.now();
    const queue = Array.from({ length: 200 }, (_, index) => order(index + 1, { createdAt: now - (index < 3 ? 45 : 5) * 60_000 }));
    expect(summarizeQueue(queue, now)).toEqual({ total: 200, late: 3, longest: 45 });
    expect(summarizeQueue([], now)).toEqual({ total: 0, late: 0, longest: 0 });
  });
});
