// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeAudioContext {
  state = "suspended";
  currentTime = 0;
  destination = {};
  onstatechange: (() => void) | null = null;
  async resume() { this.state = "running"; this.onstatechange?.(); }
  createOscillator() { return { frequency: { value: 0 }, connect: (node: unknown) => node, start: vi.fn(), stop: vi.fn() }; }
  createGain() { return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: (node: unknown) => node }; }
}

/** Toque real: o navegador manda pointerdown e, depois, click. */
async function tap(element: Element) {
  await act(async () => { fireEvent.pointerDown(element); });
  await act(async () => { fireEvent.click(element); });
}

describe("SoundToggle", () => {
  beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const { SoundToggle } = await import("../client/src/components/SoundToggle");
    render(createElement(SoundToggle));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("um toque em 'Ativar som' liga (não liga e desliga); outro toque desliga", async () => {
    await tap(screen.getByRole("button", { name: "Ativar som" }));
    await tap(screen.getByRole("button", { name: "Som ligado" }));
    expect(screen.getByRole("button", { name: "Som desligado" })).toBeTruthy();
  });

  it("tocar em qualquer outro ponto da tela também libera o som", async () => {
    await tap(document.body);
    expect(screen.getByRole("button", { name: "Som ligado" })).toBeTruthy();
  });
});
