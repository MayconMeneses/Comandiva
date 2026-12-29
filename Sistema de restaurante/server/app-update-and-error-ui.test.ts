// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import ErrorBoundary from "../client/src/components/ErrorBoundary";
import UpdatePrompt, { UPDATE_CHECK_INTERVAL_MS } from "../client/src/components/UpdatePrompt";

type Callbacks = Parameters<Parameters<typeof UpdatePrompt>[0]["register"]>[0];

function fakeRegister() {
  const update = vi.fn().mockResolvedValue(undefined);
  const holder: { callbacks?: Callbacks } = {};
  return { update, holder, register: (callbacks: Callbacks) => { holder.callbacks = callbacks; return update; } };
}

afterEach(() => { cleanup(); vi.useRealTimers(); window.history.pushState({}, "", "/"); });

describe("aviso de versão nova", () => {
  it("só aparece quando há versão nova, e \"Atualizar\" aplica", () => {
    const fake = fakeRegister();
    render(createElement(UpdatePrompt, { register: fake.register }));
    expect(screen.queryByText("Nova versão disponível.")).toBeNull();
    act(() => fake.holder.callbacks?.onNeedRefresh?.());
    expect(screen.getByRole("status").textContent).toContain("Nova versão disponível.");
    fireEvent.click(screen.getByRole("button", { name: "Atualizar" }));
    expect(fake.update).toHaveBeenCalledWith(true);
  });

  it("procura versão nova de tempos em tempos", () => {
    vi.useFakeTimers();
    const fake = fakeRegister();
    const registration = { update: vi.fn().mockResolvedValue(undefined) };
    render(createElement(UpdatePrompt, { register: fake.register }));
    act(() => fake.holder.callbacks?.onRegisteredSW?.("/sw.js", registration as unknown as ServiceWorkerRegistration));
    act(() => { vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS * 2); });
    expect(registration.update).toHaveBeenCalledTimes(2);
  });

  it("na TV da cozinha, sem mouse, aplica sozinho", () => {
    window.history.pushState({}, "", "/cozinha/tv");
    const fake = fakeRegister();
    render(createElement(UpdatePrompt, { register: fake.register }));
    act(() => fake.holder.callbacks?.onNeedRefresh?.());
    expect(fake.update).toHaveBeenCalledWith(true);
  });

  it("o build não troca o app sozinho por baixo da tela aberta", () => {
    const config = readFileSync(resolve(import.meta.dirname, "../vite.config.ts"), "utf8");
    expect(config).toContain('registerType: "prompt"');
    expect(config).not.toContain("skipWaiting: true");
  });
});

describe("tela de erro", () => {
  it("fala português e não mostra a pilha do erro", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Broken = (): never => { throw new Error("segredo interno da pilha"); };
    const { container } = render(createElement(ErrorBoundary, null, createElement(Broken)));
    expect(screen.getByRole("alert").textContent).toContain("Algo deu errado");
    expect(screen.getByRole("button", { name: "Recarregar página" })).toBeTruthy();
    expect(container.textContent).not.toContain("segredo interno");
    expect(container.querySelector("pre")).toBeNull();
    quiet.mockRestore();
  });
});
