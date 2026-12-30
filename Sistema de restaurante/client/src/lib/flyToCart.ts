export const prefersReducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A foto do prato "voa" até a barra do pedido. Devolve false quando não há animação (aí a tela mostra um aviso em texto). */
export function flyToCart(image: Element | null | undefined): boolean {
  const target = document.querySelector(".sf-bar");
  if (!(image instanceof HTMLImageElement) || !target || typeof image.animate !== "function" || prefersReducedMotion()) return false;
  const from = image.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const copy = document.createElement("img");
  copy.src = image.currentSrc || image.src;
  copy.alt = "";
  copy.className = "sf-fly";
  Object.assign(copy.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  document.body.append(copy);
  copy.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${to.left + 40 - from.left - from.width / 2}px, ${to.top + 30 - from.top - from.height / 2}px) scale(.12)`, opacity: 0.7 }], { duration: 420, easing: "cubic-bezier(.5,0,.7,.4)" }).onfinish = () => copy.remove();
  return true;
}
