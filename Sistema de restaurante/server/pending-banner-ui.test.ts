// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Faixa de pedido pendente: não descarta no erro só no sucesso. */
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
import { persistPendingOrder, readValidPendingOrders } from "../client/src/lib/pendingOrderQueue";

const payload = {
  items: [{ productId: 1, quantity: 1, addonOptionIds: [] as number[] }],
  fulfillmentType: "PICKUP" as const,
  paymentMethod: "PIX" as const,
  customer: { name: "Maria", phone: "85999991234" },
  operationId: "op-pendente-1",
};
const persist = () => persistPendingOrder({ type: "order.create", screen: "checkout", payload, createdAt: Date.now(), itemCount: 1, schemaVersion: 1 });
const retry = () => fireEvent.click(screen.getByRole("button", { name: "Tentar enviar agora" }));

beforeEach(() => { localStorage.clear(); server.error = null; setLocation.mockClear(); persist(); });
afterEach(() => cleanup());

describe("PendingOrderBanner", () => {
  it("no sucesso a pendência sai", () => {
    render(createElement(PendingOrderBanner));
    retry();
    expect(readValidPendingOrders()).toHaveLength(0);
  });

  it("num erro a pendência continua salva e na tela", () => {
    server.error = { message: "Falha de rede" };
    render(createElement(PendingOrderBanner));
    retry();
    expect(readValidPendingOrders()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Tentar enviar agora" })).toBeTruthy();
  });
});
