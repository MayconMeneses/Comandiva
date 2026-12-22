// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNewIdAlert } from "./useNewIdAlert";

afterEach(() => vi.useRealTimers());

describe("useNewIdAlert", () => {
  const setup = (initial: number[] | undefined) => {
    const play = vi.fn();
    const hook = renderHook(({ ids }: { ids: number[] | undefined }) => useNewIdAlert(ids, play), { initialProps: { ids: initial } });
    return { play, ...hook };
  };

  it("não toca pelo que já estava na tela ao abrir; toca e destaca só o que chega depois", () => {
    const { play, result, rerender } = setup([1, 2]);
    expect(play).not.toHaveBeenCalled();
    rerender({ ids: [1, 2, 3] });
    expect(play).toHaveBeenCalledTimes(1);
    expect([...result.current]).toEqual([3]);
  });

  it("toca pelo primeiro pedido de uma fila que abriu vazia", () => {
    const { play, rerender } = setup([]);
    rerender({ ids: [9] });
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("offline (indefinido) não compara; na volta avisa o que chegou e não repete os antigos", () => {
    const { play, result, rerender } = setup([1]);
    rerender({ ids: undefined });
    expect(play).not.toHaveBeenCalled();
    rerender({ ids: [1, 2] });
    expect(play).toHaveBeenCalledTimes(1);
    expect([...result.current]).toEqual([2]);
  });

  it("pedido que sai e volta à lista não toca de novo, e o destaque expira", () => {
    vi.useFakeTimers();
    const { play, result, rerender } = setup([]);
    rerender({ ids: [1] });
    rerender({ ids: [] });
    rerender({ ids: [1] });
    expect(play).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(result.current.size).toBe(0);
  });
});
