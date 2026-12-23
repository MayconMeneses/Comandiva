import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** Sem mexer nas setas por este tempo, a TV volta aos pedidos mais antigos. */
export const BACK_TO_FIRST_MS = 30_000;

/** Quantas páginas de `width` cabem no conteúdo. `gap` separa a última coluna de uma página da primeira da seguinte. */
export function countPages(scrollWidth: number, width: number, gap: number): number {
  return width > 0 ? Math.max(1, Math.ceil((scrollWidth + gap - 1) / (width + gap))) : 1;
}

/**
 * Divide a fila em páginas do tamanho da tela, sem rolagem. As setas trocam a página; um pedido novo entra no fim e não
 * muda a página aberta. `contentKey` muda quando os pedidos mudam.
 */
export function useTvPages(contentKey: string) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState({ pages: 1, hidden: 0 });
  const [page, setPage] = useState(0);
  const current = Math.min(page, layout.pages - 1);

  const measure = useCallback(() => {
    const element = containerRef.current;
    if (!element) return;
    const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
    const pages = countPages(element.scrollWidth, element.clientWidth, gap);
    element.scrollLeft = current * (element.clientWidth + gap);
    // Mede pelo que ficou visível: a última página encosta no fim e repete algumas colunas da anterior.
    const start = element.scrollLeft;
    const cards = Array.from(element.children) as HTMLElement[];
    const origin = cards[0]?.offsetLeft ?? 0;
    const hidden = cards.filter(card => { const left = card.offsetLeft - origin; return left < start - 1 || left >= start + element.clientWidth; }).length;
    setLayout(previous => previous.pages === pages && previous.hidden === hidden ? previous : { pages, hidden });
  }, [current]);

  useLayoutEffect(measure, [measure, contentKey]);
  useEffect(() => {
    const element = containerRef.current;
    if (!element || !("ResizeObserver" in window)) return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // Os cartões também: a letra que carrega depois muda a altura deles sem mudar a da tela.
    for (const card of Array.from(element.children)) observer.observe(card);
    return () => observer.disconnect();
    // `contentKey`: o quadro só existe quando há pedidos, então o observador é religado quando a fila muda.
  }, [measure, contentKey]);

  const { pages } = layout;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Com o NumLock desligado, o 4 e o 6 do teclado numérico chegam como setas: ali são números, não páginas.
      if (pages < 2 || event.code.startsWith("Numpad")) return;
      const move = event.key === "ArrowRight" || event.key === "PageDown" ? 1 : event.key === "ArrowLeft" || event.key === "PageUp" ? -1 : 0;
      if (!move) return;
      event.preventDefault();
      setPage(value => (Math.min(value, pages - 1) + move + pages) % pages);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pages]);

  useEffect(() => {
    if (!page) return;
    const timer = setTimeout(() => setPage(0), BACK_TO_FIRST_MS);
    return () => clearTimeout(timer);
  }, [page]);

  return { containerRef, page: current, pages, hidden: layout.hidden };
}
