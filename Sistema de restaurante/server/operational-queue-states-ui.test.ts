// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * "Carregando", "sem dado" e "fila vazia" são estados diferentes, e uma atualização que falha não pode apagar os pedidos
 * que já estão na tela da cozinha e do balcão.
 */
const state = vi.hoisted(() => ({ snapshot: {} as Record<string, unknown> }));

vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 2, name: "Equipe", role: "staff" }, loading: false, logout: vi.fn() }) }));
vi.mock("@/hooks/useOperationalSnapshot", () => ({ useOperationalSnapshot: () => state.snapshot }));
vi.mock("@/components/TableMapManager", () => ({ default: () => null }));
vi.mock("@/components/NewCounterOrder", () => ({ default: () => null }));
vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false, isPaused: false, failureCount: 0, error: null, mutate: vi.fn() }) };
  return {
    trpc: {
      useUtils: () => ({ admin: { operationalSnapshot: { invalidate: vi.fn() } } }),
      catalog: { settings: { useQuery: () => ({ data: undefined }) } },
      admin: { mySnapshot: { useQuery: () => ({ data: undefined, isLoading: false }) }, kitchenTv: { useQuery: () => ({ data: undefined }) }, updateOrderStatus: mutation, markOrderReady: mutation, undoOrderReady: mutation },
    },
  };
});

import Kitchen from "../client/src/pages/Kitchen";
import RestaurantOrders from "../client/src/pages/RestaurantOrders";

const base = { data: undefined, isLoading: false, isOffline: false, cachedAt: undefined, updatedAt: undefined, error: null, isFetching: false, refetch: vi.fn() };
const order = { id: 7, publicCode: "PX-7", customerName: "Joana", customerPhone: "85999990000", fulfillmentType: "PICKUP", origin: "SITE", tableLabel: null, status: "ACCEPTED", totalCents: 1000, createdAt: Date.now(), acceptedAt: null, preparingAt: null, readyAt: null, customerNote: null, items: [] };
const data = { orders: [order], recentCancellations: [], tables: [], pendingServiceRequests: [] };

afterEach(() => cleanup());

describe.each([
  ["cozinha", Kitchen, "a fila", /Nenhum pedido na fila agora/],
  ["painel de pedidos", RestaurantOrders, "os pedidos", /Nenhum pedido em andamento/],
] as const)("estados da fila: %s", (_name, Page, subject, emptyText) => {
  it("antes do primeiro dado mostra carregando, nunca \"nenhum pedido\"", () => {
    state.snapshot = { ...base, isLoading: true };
    render(createElement(Page));
    expect(screen.getByText(new RegExp(`Carregando ${subject}`))).toBeTruthy();
    expect(screen.queryByText(emptyText)).toBeNull();
  });

  it("sem rede e sem cópia salva não finge que a fila está vazia", () => {
    state.snapshot = { ...base, isOffline: true };
    render(createElement(Page));
    expect(screen.getByText(/sem pedidos salvos neste aparelho/)).toBeTruthy();
    expect(screen.queryByText(emptyText)).toBeNull();
  });

  it("erro numa atualização avisa e mantém o pedido na tela", () => {
    state.snapshot = { ...base, data, error: new Error("Servidor indisponível"), updatedAt: Date.now() };
    render(createElement(Page));
    expect(screen.getByRole("alert").textContent).toMatch(/Não foi possível atualizar.*Servidor indisponível/);
    expect(screen.getByText(/Joana/)).toBeTruthy();
  });

  it("com dado e sem pedido, aí sim mostra a fila vazia", () => {
    state.snapshot = { ...base, data: { ...data, orders: [] } };
    render(createElement(Page));
    expect(screen.getByText(emptyText)).toBeTruthy();
  });
});
