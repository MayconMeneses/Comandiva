import { afterEach, describe, expect, it, vi } from "vitest";

describe("checkRateLimit", () => {
  afterEach(() => vi.useRealTimers());

  it("a limpeza periódica não apaga uma janela de 1h antes da hora", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { checkRateLimit } = await import("./rateLimit");
    const options = { maxAttempts: 1, windowMs: 60 * 60 * 1000 };
    expect(checkRateLimit("hora", options).allowed).toBe(true);
    vi.advanceTimersByTime(30 * 60 * 1000);
    expect(checkRateLimit("hora", options).allowed).toBe(false);
    vi.advanceTimersByTime(31 * 60 * 1000);
    expect(checkRateLimit("hora", options).allowed).toBe(true);
  });
});
