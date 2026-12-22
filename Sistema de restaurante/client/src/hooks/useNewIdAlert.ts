import { useEffect, useRef, useState } from "react";

const HIGHLIGHT_MS = 60_000;

/** Ids que nunca apareceram antes. Na primeira carga (`seen` nulo) nada é novo: abrir a tela não pode tocar por tudo que já estava lá. */
export function findNewIds(seen: ReadonlySet<number> | null, ids: number[]): number[] {
  return seen ? ids.filter(id => !seen.has(id)) : [];
}

/**
 * Avisa quando aparece um id novo na lista e devolve os que ainda estão em
 * destaque. `ids` indefinido = ainda sem dado ao vivo (carregando ou offline):
 * não compara nada, e o que chegar nesse intervalo é avisado na volta.
 */
export function useNewIdAlert(ids: number[] | undefined, play: () => void): ReadonlySet<number> {
  const [highlighted, setHighlighted] = useState<ReadonlySet<number>>(new Set());
  const seenRef = useRef<Set<number> | null>(null);
  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const key = ids?.join(",");

  useEffect(() => {
    if (key === undefined) return;
    const current = key ? key.split(",").map(Number) : [];
    const fresh = findNewIds(seenRef.current, current);
    seenRef.current = new Set([...(seenRef.current ?? []), ...current]);
    if (!fresh.length) return;
    play();
    setHighlighted(previous => new Set([...previous, ...fresh]));
    const timer = setTimeout(() => {
      timersRef.current.delete(timer);
      setHighlighted(previous => new Set([...previous].filter(id => !fresh.includes(id))));
    }, HIGHLIGHT_MS);
    timersRef.current.add(timer);
  }, [key, play]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => { for (const timer of timers) clearTimeout(timer); };
  }, []);

  return highlighted;
}
