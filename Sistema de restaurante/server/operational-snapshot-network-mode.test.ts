// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { renderHook } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { describe, expect, it, vi } from "vitest";

/**
 * Sem `networkMode: "always"` o React Query só pausa a consulta quando o aparelho perde a rede: nada vira erro e o painel
 * não mostra "Sem conexão". E, sem dado nenhum, cada nova tentativa zera o erro — a tela não pode voltar a "carregando".
 */
const state = vi.hoisted(() => ({ options: undefined as Record<string, unknown> | undefined, query: {} as Record<string, unknown> }));

vi.mock("@/lib/trpc", () => ({
  trpc: { admin: { operationalSnapshot: { useQuery: (_input: unknown, options: Record<string, unknown>) => { state.options = options; return state.query; } } } },
}));

import { useOperationalSnapshot } from "../client/src/hooks/useOperationalSnapshot";

describe("useOperationalSnapshot sem rede", () => {
  it("continua consultando sem rede e segue avisando durante a nova tentativa", () => {
    state.query = { data: undefined, error: TRPCClientError.from(new TypeError("Failed to fetch")), isLoading: false, isFetching: false, errorUpdatedAt: 1, dataUpdatedAt: 0, refetch: vi.fn() };
    const { result, rerender } = renderHook(() => useOperationalSnapshot({ enabled: true }));
    expect(state.options?.networkMode).toBe("always");
    expect(result.current.isOffline).toBe(true);

    state.query = { ...state.query, error: null, isLoading: true, isFetching: true };
    rerender();
    expect(result.current.isOffline).toBe(true);
    expect(result.current.isLoading).toBe(false);
  });
});
