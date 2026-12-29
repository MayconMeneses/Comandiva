// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Botão "Registrar pagamento recebido" no painel de pedidos: só com confirmação. */
const mutate = vi.hoisted(() => vi.fn());
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => ({ user: null, loading: false, logout: vi.fn() }) }));
vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false, isPaused: false, failureCount: 0, error: null, mutate: vi.fn() }) };
  return {
    trpc: {
      useUtils: () => ({ admin: { operationalSnapshot: { invalidate: vi.fn() }, orders: { invalidate: vi.fn() } } }),
      catalog: { settings: { useQuery: () => ({ data: undefined }) } },
      admin: { kitchenTv: { useQuery: () => ({ data: undefined }) }, updateOrderStatus: mutation, registerPaymentReceived: { useMutation: () => ({ isPending: false, error: null, mutate }) } },
    },
  };
});

import { OrderCard } from "../client/src/pages/RestaurantOrders";

const order = { id: 7, publicCode: "PX-7", customerName: "Joana", customerPhone: "85999990000", fulfillmentType: "PICKUP" as const, origin: "SITE", tableLabel: null, status: "PENDING", totalCents: 1000, createdAt: Date.now(), acceptedAt: null, preparingAt: null, customerNote: null, items: [], paymentState: "PENDING", paymentMethod: "PIX", paymentByGateway: false };
const button = () => screen.queryByRole("button", { name: "Registrar pagamento recebido" });

afterEach(() => { cleanup(); vi.restoreAllMocks(); mutate.mockClear(); });

describe("painel de pedidos: registrar pagamento", () => {
  it("só registra depois de confirmar", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(createElement(OrderCard, { order }));
    fireEvent.click(button()!);
    expect(mutate).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(button()!);
    expect(mutate).toHaveBeenCalledWith({ orderId: 7 });
  });

  it("não aparece em pedido pago nem, para a equipe, em cobrança online", () => {
    render(createElement(OrderCard, { order: { ...order, paymentState: "PAID" } }));
    expect(button()).toBeNull();
    cleanup();
    render(createElement(OrderCard, { order: { ...order, paymentByGateway: true } }));
    expect(button()).toBeNull();
    cleanup();
    render(createElement(OrderCard, { order: { ...order, paymentByGateway: true }, isAdmin: true }));
    expect(button()).toBeTruthy();
  });
});
