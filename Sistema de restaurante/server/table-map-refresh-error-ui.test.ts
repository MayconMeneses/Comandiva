// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Erro numa atualização do mapa de mesas avisa, mas não troca o mapa já carregado pela caixa de erro. */
const state = vi.hoisted(() => ({ snapshot: {} as Record<string, unknown> }));
vi.mock("@/hooks/useOperationalSnapshot", () => ({ useOperationalSnapshot: () => state.snapshot }));
vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false, mutate: vi.fn() }) };
  return {
    trpc: {
      useUtils: () => ({ admin: { operationalSnapshot: { invalidate: vi.fn() } } }),
      catalog: { settings: { useQuery: () => ({ data: undefined }) } },
      admin: { seatTable: mutation, resolveServiceRequest: mutation },
    },
  };
});

import TableMapManager from "../client/src/components/TableMapManager";

const row = { table: { id: 1, label: "Mesa 1", sector: "Salão", capacity: 4, status: "FREE" }, session: null, totalCents: 0, minutesToReservation: null, oldestActiveOrderAt: null, hasPendingOrder: false };
const base = { isLoading: false, isOffline: false, cachedAt: undefined, updatedAt: undefined, isFetching: false, refetch: vi.fn() };

afterEach(() => cleanup());

describe("mapa de mesas com erro", () => {
  it("mantém o mapa carregado e avisa", () => {
    state.snapshot = { ...base, data: { tables: [row], pendingServiceRequests: [] }, error: new Error("Servidor indisponível") };
    render(createElement(TableMapManager));
    expect(screen.getByText("Mesa 1")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/Não foi possível atualizar.*Servidor indisponível/);
  });

  it("sem mapa nenhum, mostra o erro de carregamento", () => {
    state.snapshot = { ...base, data: undefined, error: new Error("Servidor indisponível") };
    render(createElement(TableMapManager));
    expect(screen.getByRole("alert").textContent).toMatch(/Não foi possível carregar o mapa de mesas/);
  });
});
