// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { onlineManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Sem rede, o React Query (networkMode "online", o padrão) só pausa a consulta: não há erro, e a tela ficava
 * "carregando" ou mostrando dado velho sem avisar. O painel precisa dizer "Sem conexão" e a hora da última atualização.
 */
const net = vi.hoisted(() => ({ up: true }));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    admin: {
      operationalSnapshot: {
        useQuery: (_input: unknown, opts: Record<string, unknown>) =>
          useQuery({
            queryKey: ["snapshot"],
            queryFn: async () => {
              if (!net.up) throw TRPCClientError.from(new TypeError("Failed to fetch"));
              return { orders: [], recentCancellations: [], tables: [], pendingServiceRequests: [] };
            },
            ...opts,
            retry: false,
          }),
      },
    },
  },
}));

import { useOperationalSnapshot } from "../client/src/hooks/useOperationalSnapshot";

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useOperationalSnapshot({ enabled: true }), { wrapper });
}

afterEach(() => { cleanup(); net.up = true; onlineManager.setOnline(true); });

describe("painel sem rede", () => {
  it("com o navegador offline, avisa que está sem conexão em vez de ficar pausado", async () => {
    net.up = false;
    onlineManager.setOnline(false);
    const { result } = setup();
    await waitFor(() => expect(result.current.isOffline).toBe(true));
    expect(result.current.isLoading).toBe(false);
  });

  it("a queda no meio do expediente mantém os pedidos e informa a hora da última atualização", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.data).toBeDefined());
    const before = Date.now();
    net.up = false;
    onlineManager.setOnline(false);
    await act(async () => { result.current.refetch(); });
    await waitFor(() => expect(result.current.isOffline).toBe(true));
    expect(result.current.data).toBeDefined();
    expect(result.current.cachedAt).toBeGreaterThan(0);
    expect(result.current.cachedAt).toBeLessThanOrEqual(before);
  });
});
