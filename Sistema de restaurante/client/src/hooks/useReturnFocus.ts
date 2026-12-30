import { useRef } from "react";

/**
 * Devolve o foco a quem abriu um diálogo sem `DialogTrigger` (o Radix só devolve o foco ao próprio gatilho). Espalhar o
 * retorno no conteúdo do diálogo.
 */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => { opener.current = document.activeElement as HTMLElement | null; },
    onCloseAutoFocus: (event: Event) => { event.preventDefault(); opener.current?.focus(); },
  };
}
