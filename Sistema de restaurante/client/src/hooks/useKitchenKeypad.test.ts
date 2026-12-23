// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useKitchenKeypad } from "./useKitchenKeypad";

function press(init: KeyboardEventInit, target: EventTarget = window) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(event); });
  return event;
}
const digit = (value: string) => press({ key: value, code: `Numpad${value}` });

describe("useKitchenKeypad", () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); document.body.innerHTML = ""; });
  const setup = (enabled = true) => {
    const onSubmit = vi.fn();
    const onUndo = vi.fn();
    const hook = renderHook((props: { enabled: boolean }) => useKitchenKeypad({ ...props, onSubmit, onUndo }), { initialProps: { enabled } });
    return { onSubmit, onUndo, ...hook };
  };

  it("dígitos + Enter enviam o número e limpam", () => {
    const { onSubmit, result } = setup();
    digit("1"); digit("2");
    expect(result.current).toBe("12");
    expect(press({ key: "Enter", code: "NumpadEnter" }).defaultPrevented).toBe(true);
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(12);
    expect(result.current).toBe("");
  });

  it("funciona com o NumLock desligado (tecla 8 chega como seta)", () => {
    const { onSubmit } = setup();
    press({ key: "ArrowUp", code: "Numpad8" });
    press({ key: "Enter", code: "NumpadEnter" });
    expect(onSubmit).toHaveBeenCalledWith(8);
  });

  it("setas e OK do controle remoto continuam livres para rolar e clicar", () => {
    const { onSubmit } = setup();
    expect(press({ key: "ArrowDown", code: "ArrowDown" }).defaultPrevented).toBe(false);
    expect(press({ key: "Enter", code: "Enter" }).defaultPrevented).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("Enter do teclado numérico sem número não aciona o botão em foco", () => {
    const { onSubmit } = setup();
    expect(press({ key: "Enter", code: "NumpadEnter" }).defaultPrevented).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("Backspace apaga, − desfaz, tecla presa não repete", () => {
    const { onUndo, result } = setup();
    digit("4"); digit("5");
    press({ key: "5", code: "Numpad5", repeat: true });
    press({ key: "Backspace", code: "Backspace" });
    expect(result.current).toBe("4");
    press({ key: "-", code: "NumpadSubtract" });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(result.current).toBe("");
  });

  it("esquece um número digitado pela metade", () => {
    vi.useFakeTimers();
    const { result } = setup();
    digit("7");
    act(() => { vi.advanceTimersByTime(8000); });
    expect(result.current).toBe("");
  });

  it("não rouba o que se digita num campo e não faz nada desligado", () => {
    const input = document.body.appendChild(document.createElement("input"));
    const { result, rerender } = setup();
    press({ key: "3", code: "Digit3" }, input);
    expect(result.current).toBe("");
    rerender({ enabled: false });
    digit("3");
    expect(result.current).toBe("");
  });
});
