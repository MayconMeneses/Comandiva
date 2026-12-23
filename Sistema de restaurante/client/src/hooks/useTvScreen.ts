import { useEffect, useState } from "react";

/**
 * Ajustes de tela da TV: letra proporcional à largura (uma TV Box informa 960, 1280 ou 1920 pontos para a mesma tela Full
 * HD) e tela acesa enquanto aberta, nos navegadores que permitem.
 */
export function useTvScreen() {
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.fontSize;
    root.style.fontSize = "max(12px, 1vw)";
    return () => { root.style.fontSize = previous; };
  }, []);

  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let closed = false;
    // O navegador solta a trava quando a página é escondida: pede de novo na volta.
    const hold = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then(value => { if (closed) void value.release(); else lock = value; }, () => { /* aparelho não permite: fica a configuração dele */ });
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => { closed = true; document.removeEventListener("visibilitychange", hold); void lock?.release(); };
  }, []);

  const [fullscreen, setFullscreen] = useState(() => Boolean(document.fullscreenElement));
  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const canEnter = !fullscreen && document.fullscreenEnabled;
  return { enterFullscreen: canEnter ? () => { document.documentElement.requestFullscreen().catch(() => { /* recusado pelo aparelho */ }); } : undefined };
}
