// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** O comprovante do aceite segue a modalidade definida no Master, igual nas três telas que aceitam pedido. */
const state = vi.hoisted(() => ({ kitchenTv: undefined as undefined | { allowed: boolean; mode: string }, mutate: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/deviceId", () => ({ getDeviceId: () => "device-test-123" }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    admin: {
      kitchenTv: { useQuery: () => ({ data: state.kitchenTv }) },
      updateOrderStatus: { useMutation: () => ({ isPending: false, isPaused: false, failureCount: 0, error: null, mutate: state.mutate }) },
    },
    catalog: { settings: { useQuery: () => ({ data: undefined }) } },
  },
}));

import { OrderStatusActions } from "../client/src/components/OrderManagement";
import { OrderActions } from "../client/src/components/admin/OrdersTable";
import { OrderCard } from "../client/src/pages/RestaurantOrders";

const base = { id: 7, publicCode: "PX-7", customerName: "Ana", customerPhone: "0", origin: "ONLINE", tableLabel: null, totalCents: 1000, createdAt: 1, acceptedAt: null, preparingAt: null, customerNote: null, items: [] };
const screens = [["painel do atendente", OrderCard], ["pedidos do admin", OrderStatusActions], ["visão geral", OrderActions]] as const;
const types = ["DELIVERY", "PICKUP", "DINE_IN"] as const;

type Callbacks = { onSuccess: () => void; onError: () => void };
function clickNext(Component: (typeof screens)[number][1], status: string, fulfillmentType: (typeof types)[number], label: RegExp) {
  render(createElement(Component as never, { order: { ...base, status, fulfillmentType } } as never));
  fireEvent.click(screen.getByRole("button", { name: label }));
  return state.mutate.mock.calls[0]![1] as Callbacks;
}

it("o cartão do painel sai de cena sem erro quando o pedido é concluído", () => {
  const view = render(createElement(OrderCard as never, { order: { ...base, status: "PENDING", fulfillmentType: "PICKUP" } } as never));
  view.rerender(createElement(OrderCard as never, { order: { ...base, status: "COMPLETED", fulfillmentType: "PICKUP" } } as never));
  expect(view.container.innerHTML).toBe("");
  cleanup();
});

describe.each(screens)("%s", (_name, Component) => {
  let tab: { location: { href: string }; close: ReturnType<typeof vi.fn> };
  let open: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    state.mutate.mockClear(); state.kitchenTv = undefined;
    tab = { location: { href: "" }, close: vi.fn() };
    open = vi.fn(() => tab);
    vi.stubGlobal("open", open);
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it.each(types)("impressora e TV: aceitar %s abre o comprovante depois da resposta", type => {
    state.kitchenTv = { allowed: true, mode: "BOTH" };
    const callbacks = clickNext(Component, "PENDING", type, /aceitar/i);
    expect(open).toHaveBeenCalledTimes(1);
    expect(tab.location.href).toBe("");
    callbacks.onSuccess();
    expect(tab.location.href).toBe("/admin/comprovante/7?autoprint=1");
  });

  it.each(types)("só TV: aceitar %s não abre comprovante", type => {
    state.kitchenTv = { allowed: true, mode: "TV" };
    clickNext(Component, "PENDING", type, /aceitar/i).onSuccess();
    expect(open).not.toHaveBeenCalled();
  });

  it("licença ainda carregando: imprime; aceite recusado fecha a aba", () => {
    const callbacks = clickNext(Component, "PENDING", "DELIVERY", /aceitar/i);
    callbacks.onError();
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(tab.location.href).toBe("");
  });

  it("outra etapa não imprime", () => {
    clickNext(Component, "PREPARING", "DELIVERY", /entrega/i).onSuccess();
    expect(open).not.toHaveBeenCalled();
  });
});
