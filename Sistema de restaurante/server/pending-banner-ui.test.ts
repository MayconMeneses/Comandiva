// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Faixa de pedido pendente: não descarta no erro e, no sucesso, limpa a sacola e leva ao acompanhamento. */
type Options = { onSuccess?: (result: unknown, input: never) => void; onError?: (error: { message: string; data?: { code?: string } }) => void; onSettled?: () => void };
const { server, setLocation } = vi.hoisted(() => ({ server: { error: null as null | { message: string; data?: { code?: string } } }, setLocation: vi.fn() }));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("wouter", () => ({ useLocation: () => ["/", setLocation] }));
vi.mock("@/lib/trpc", () => {
  const useMutation = (options: Options = {}) => ({
    isPending: false, isPaused: false, failureCount: 0,
    mutate: (input: never) => {
      if (server.error) options.onError?.(server.error);
      else options.onSuccess?.({ publicCode: "CD-NOVO123" }, input);
      options.onSettled?.();
    },
  });
  const invalidate = () => undefined;
  return {
    trpc: {
      useUtils: () => ({ order: { track: { invalidate } }, admin: { orders: { invalidate }, operationalSnapshot: { invalidate }, dashboard: { invalidate } } }),
      catalog: { settings: { useQuery: () => ({ data: { offlineResilienceEnabled: true } }) } },
      order: { create: { useMutation }, createCardPayment: { useMutation } },
      table: { addRound: { useMutation } },
      admin: { addManualRound: { useMutation }, updateOrderStatus: { useMutation }, recordBillPayment: { useMutation } },
    },
  };
});

import PendingOrderBanner from "../client/src/components/PendingOrderBanner";
import { findPendingCheckoutOperationId, persistPendingOrder, readValidPendingOrders } from "../client/src/lib/pendingOrderQueue";
import { loadOrderCodes } from "../client/src/lib/savedCustomer";

const payload = {
  items: [{ productId: 1, quantity: 1, addonOptionIds: [] as number[] }],
  fulfillmentType: "PICKUP" as const,
  paymentMethod: "PIX" as const,
  customer: { name: "Maria", phone: "85999991234" },
  operationId: "op-pendente-1",
};
const cartLine = (productId: number, quantity: number) => ({ id: `l${productId}`, productId, quantity, name: "x", basePriceCents: 100, addons: [] });
const persist = () => persistPendingOrder({ type: "order.create", screen: "checkout", payload, createdAt: Date.now(), itemCount: 1, schemaVersion: 1 });
const retry = () => fireEvent.click(screen.getByRole("button", { name: "Tentar enviar agora" }));

beforeEach(() => { localStorage.clear(); server.error = null; setLocation.mockClear(); persist(); });
afterEach(() => cleanup());

describe("PendingOrderBanner", () => {
  it("num erro a pendência continua salva e na tela", () => {
    server.error = { message: "Falha de rede" };
    render(createElement(PendingOrderBanner));
    retry();
    expect(readValidPendingOrders()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Tentar enviar agora" })).toBeTruthy();
  });

  it("no sucesso tira da sacola só o que foi enviado, guarda o código e abre o acompanhamento", () => {
    localStorage.setItem("comandiva-cart-v1", JSON.stringify([cartLine(1, 1), cartLine(2, 3)]));
    render(createElement(PendingOrderBanner));
    retry();
    expect(JSON.parse(localStorage.getItem("comandiva-cart-v1")!)).toEqual([cartLine(2, 3)]);
    expect(loadOrderCodes("85999991234")).toContain("CD-NOVO123");
    expect(setLocation).toHaveBeenCalledWith("/acompanhar?telefone=85999991234");
    expect(readValidPendingOrders()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Tentar enviar agora" })).toBeNull();
  });

  it("o checkout reaproveita o id só quando é o mesmo pedido", () => {
    const { operationId, ...order } = payload;
    expect(findPendingCheckoutOperationId(order)).toBe(operationId);
    // Observação, troco ou área de entrega diferentes são outro pedido.
    for (const change of [{ customerNote: "sem cebola" }, { changeForCents: 5000 }, { deliveryRouteId: 2 }]) {
      expect(findPendingCheckoutOperationId({ ...order, ...change })).toBeNull();
    }
    expect(findPendingCheckoutOperationId({ ...order, items: [{ productId: 2, quantity: 1, addonOptionIds: [] }] })).toBeNull();
  });
});
