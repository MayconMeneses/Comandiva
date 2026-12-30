import { useMenuTheme } from "@/hooks/useMenuTheme";
import { prefersReducedMotion } from "@/lib/flyToCart";
import { flushSync } from "react-dom";
import { useId, type MouseEvent } from "react";

/** Lua que vira sol: troca claro e escuro com a luz se espalhando a partir do botão. */
export default function ThemeMoon() {
  const { theme, setTheme } = useMenuTheme();
  const maskId = `lua-${useId().replace(/:/g, "")}`;
  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    const next = theme === "dark" ? "light" : "dark";
    if (typeof document.startViewTransition !== "function" || prefersReducedMotion()) { setTheme(next); return; }
    const box = event.currentTarget.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const root = document.documentElement;
    root.dataset.sfLight = "";
    const transition = document.startViewTransition(() => flushSync(() => setTheme(next)));
    transition.ready.then(() => root.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] }, { duration: 650, easing: "cubic-bezier(.4,0,.2,1)", pseudoElement: "::view-transition-new(root)" })).catch(() => undefined);
    transition.finished.catch(() => undefined).then(() => { delete root.dataset.sfLight; });
  };
  return <button type="button" className="sf-moon" aria-label="Modo claro" aria-pressed={theme === "light"} onClick={toggle}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <mask id={maskId}><rect x="-4" y="-4" width="32" height="32" fill="#fff" /><circle className="corte" cx="16.5" cy="7.5" r="7" /></mask>
      <circle className="astro" cx="12" cy="12" r="9" mask={`url(#${maskId})`} />
      <path className="raios" d="M12 1v2.5M12 20.5V23M1 12h2.5M20.5 12H23M4.2 4.2 6 6M18 18l1.8 1.8M4.2 19.8 6 18M18 6l1.8-1.8" />
    </svg>
  </button>;
}
