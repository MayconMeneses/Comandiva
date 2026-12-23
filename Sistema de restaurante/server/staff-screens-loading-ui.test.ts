// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * O login da equipe não pode ler o plano (mySnapshot é só do admin). Pedir mesmo assim deixava o painel e a cozinha ~7 s
 * em "carregando", o tempo das novas tentativas. Aqui a leitura do plano nunca termina: a equipe não pode depender dela.
 */
const state = vi.hoisted(() => ({ role: "staff", snapshotEnabled: undefined as boolean | undefined }));

vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 2, name: "Equipe", role: state.role }, loading: false, logout: vi.fn() }) }));
vi.mock("@/hooks/useOperationalSnapshot", () => ({
  useOperationalSnapshot: ({ enabled }: { enabled: boolean }) => {
    state.snapshotEnabled = enabled;
    return { data: undefined, isLoading: enabled, isOffline: false, cachedAt: undefined, error: null, isFetching: false, refetch: vi.fn() };
  },
}));
vi.mock("@/components/TableMapManager", () => ({ default: () => null }));
vi.mock("@/components/NewCounterOrder", () => ({ default: () => null }));
vi.mock("@/components/StaffAccessManager", () => ({ default: () => null }));
vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false, mutate: vi.fn() }) };
  return {
    trpc: {
      useUtils: () => ({ admin: { operationalSnapshot: { invalidate: vi.fn() } } }),
      catalog: { settings: { useQuery: () => ({ data: undefined }) } },
      admin: {
        mySnapshot: { useQuery: (_input: unknown, opts?: { enabled?: boolean }) => ({ data: undefined, isLoading: opts?.enabled !== false }) },
        kitchenTv: { useQuery: () => ({ data: undefined }) },
        updateOrderStatus: mutation, markOrderReady: mutation, undoOrderReady: mutation,
      },
    },
  };
});

import Kitchen from "../client/src/pages/Kitchen";
import RestaurantOrders from "../client/src/pages/RestaurantOrders";

afterEach(() => { cleanup(); state.snapshotEnabled = undefined; });

describe.each([
  ["cozinha", Kitchen, /Fila da cozinha/],
  ["painel de pedidos", RestaurantOrders, /Pedidos do restaurante/],
] as const)("abertura da tela: %s", (_name, Page, heading) => {
  it("a equipe vê a tela e já busca os pedidos, sem esperar o plano", () => {
    state.role = "staff";
    render(createElement(Page));
    expect(screen.getAllByText(heading).length).toBeGreaterThan(0);
    expect(state.snapshotEnabled).toBe(true);
  });

  it("o admin continua esperando o plano, para o bloqueio aparecer antes da tela", () => {
    state.role = "admin";
    render(createElement(Page));
    expect(screen.queryByText(heading)).toBeNull();
    expect(state.snapshotEnabled).toBe(false);
  });
});
