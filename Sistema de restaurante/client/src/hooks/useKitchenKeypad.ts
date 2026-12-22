import { useEffect, useRef, useState } from "react";

const MAX_DIGITS = 4;
/** Número digitado e esquecido some sozinho, pra não se juntar ao próximo. */
const FORGET_AFTER_MS = 8000;

/** `code` antes de `key`: com o NumLock desligado, a tecla 8 do teclado numérico chega como "ArrowUp". */
function digitOf(event: KeyboardEvent) {
  return /^(?:Numpad|Digit)(\d)$/.exec(event.code)?.[1] ?? (/^\d$/.test(event.key) ? event.key : undefined);
}

/**
 * Lê o teclado numérico da cozinha na página inteira (ele é um teclado comum
 * pro navegador): dígitos + Enter = pronto; "−" = desfazer; Backspace apaga.
 */
export function useKitchenKeypad({ enabled, onSubmit, onUndo }: { enabled: boolean; onSubmit: (number: number) => void; onUndo: () => void }) {
  const [typed, setTyped] = useState("");
  const typedRef = useRef("");
  const handlersRef = useRef({ onSubmit, onUndo });
  useEffect(() => { handlersRef.current = { onSubmit, onUndo }; });

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = (value: string) => {
      typedRef.current = value;
      setTyped(value);
      clearTimeout(timer);
      if (value) timer = setTimeout(() => update(""), FORGET_AFTER_MS);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true]")) return;
      const digit = digitOf(event);
      if (digit !== undefined) {
        event.preventDefault();
        if (!event.repeat && typedRef.current.length < MAX_DIGITS) update(typedRef.current + digit);
        return;
      }
      if (event.code === "NumpadEnter" && !typedRef.current) {
        // Enter solto do teclado numérico não aciona o botão em foco (ex.:
        // desligaria o som). O Enter comum fica livre: é o OK do controle remoto.
        event.preventDefault();
        return;
      }
      if (event.key === "Enter" && typedRef.current) {
        // preventDefault: senão o Enter também clicaria no botão que estiver em foco.
        event.preventDefault();
        if (event.repeat) return;
        const number = Number(typedRef.current);
        update("");
        handlersRef.current.onSubmit(number);
      } else if (event.key === "Backspace" && typedRef.current) {
        event.preventDefault();
        update(typedRef.current.slice(0, -1));
      } else if ((event.key === "-" || event.code === "NumpadSubtract") && !event.repeat) {
        event.preventDefault();
        update("");
        handlersRef.current.onUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
      typedRef.current = "";
      setTyped("");
    };
  }, [enabled]);

  return typed;
}
