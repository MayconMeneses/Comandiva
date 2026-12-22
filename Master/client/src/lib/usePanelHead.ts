import { useEffect } from "react";
import "./installPrompt";

const TAGS: Array<["meta" | "link", Record<string, string>]> = [
  ["meta", { name: "robots", content: "noindex, nofollow" }],
  ["link", { rel: "manifest", href: "/painel.webmanifest" }],
  ["meta", { name: "theme-color", content: "#211f20" }],
  ["meta", { name: "apple-mobile-web-app-capable", content: "yes" }],
  ["meta", { name: "apple-mobile-web-app-title", content: "Master" }],
];

/**
 * Cabeçalho das telas do Painel Master: fora do Google (noindex) e instalável
 * como aplicativo. O `index.html` é o mesmo do site comercial público, que
 * precisa ser indexado e não pode oferecer a instalação do painel a visitantes;
 * por isso cada tela do painel coloca as marcas ao abrir e as retira ao sair.
 */
export function usePanelHead() {
  useEffect(() => {
    const added = TAGS.map(([tag, attributes]) => {
      const element = document.createElement(tag);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      document.head.appendChild(element);
      return element;
    });
    const title = document.title;
    document.title = "Painel Master";
    const appleIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    const appleHref = appleIcon?.getAttribute("href") ?? "";
    appleIcon?.setAttribute("href", "/painel-apple-180.png");
    return () => {
      added.forEach(element => element.remove());
      document.title = title;
      appleIcon?.setAttribute("href", appleHref);
    };
  }, []);
}
