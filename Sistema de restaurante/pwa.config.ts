import type { VitePWAOptions } from "vite-plugin-pwa";

// Branding do PWA (Progressive Web App) — usado por `vite.config.ts` (injeta o
// manifest.webmanifest e as meta tags de tema) e por `scripts/generate-pwa-icons.mjs`
// (gera os ícones a partir do logo em client/public/comandiva-icon.png).
//
// Este é o ÚNICO lugar que deve mudar ao adaptar este mesmo código para um
// cliente-restaurante diferente: troque os valores abaixo, troque
// `client/public/comandiva-icon.png` pelo logo do
// cliente e rode `node scripts/generate-pwa-icons.mjs` de novo. Não é preciso
// mexer em nenhum outro arquivo para isso.
//
// Observação: `client/index.html` também tem um `<meta name="theme-color">` e
// um `<link rel="apple-touch-icon">` fixos (HTML puro não é templável pelo
// Vite sem um sistema de build extra) — se mudar `themeColor` ou os ícones
// aqui, atualize aquelas duas linhas também. É a única duplicação aceita.
export const PWA_BRANDING = {
  /** Nome completo — aparece na tela de instalação e no splash screen. */
  name: "Comandiva — Peça online",
  /** Nome curto — aparece embaixo do ícone na home screen (máx. ~12 chars). */
  shortName: "Comandiva",
  /** Descrição curta usada no manifest. */
  description: "Peça online no Comandiva: hambúrgueres artesanais, pizzas, porções e bebidas. Delivery ou retirada, com acompanhamento do pedido em tempo real.",
  /** Cor da barra de status/tema do navegador e do splash screen. */
  themeColor: "#15120f",
  /** Cor de fundo do splash screen mostrado durante o carregamento do app instalado. */
  backgroundColor: "#15120f",
} as const;

/**
 * Regras do Service Worker para o cardápio público (tRPC `catalog.*`), usadas por `vite.config.ts`.
 *
 * O cliente tRPC manda queries como GET e agrupa vários procedimentos na mesma URL
 * (`/api/trpc/catalog.list,catalog.promotions?batch=1&...`), então as duas regras só entram quando TODOS os
 * procedimentos do lote são do router "catalog" — dado público. Qualquer outro procedimento misturado cai no
 * "NetworkOnly" do vite.config.ts.
 *
 * As funções são copiadas como texto para dentro do sw.js: não podem usar nada de fora do próprio corpo.
 */
export const CATALOG_RUNTIME_CACHING: NonNullable<NonNullable<VitePWAOptions["workbox"]>["runtimeCaching"]> = [
  // Loja aberta/fechada, preço, item disponível e promoção: vale a rede; a cópia salva só entra sem rede ou depois
  // de 3 s. Um lote com qualquer um destes segue esta regra.
  {
    urlPattern: ({ url }: { url: URL }) => {
      if (!url.pathname.startsWith("/api/trpc/")) return false;
      const procedures = url.pathname.slice("/api/trpc/".length).split(",");
      return procedures.every(p => p.startsWith("catalog.")) && procedures.some(p => p === "catalog.settings" || p === "catalog.list" || p === "catalog.promotions");
    },
    handler: "NetworkFirst",
    method: "GET",
    options: {
      cacheName: "mm-catalog-api",
      networkTimeoutSeconds: 3,
      expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 },
      cacheableResponse: { statuses: [0, 200] },
    },
  },
  // O resto do cardápio (eventos, perguntas, áreas de entrega) muda pouco: abre na hora e atualiza por trás.
  {
    urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith("/api/trpc/") && url.pathname.slice("/api/trpc/".length).split(",").every(p => p.startsWith("catalog.")),
    handler: "StaleWhileRevalidate",
    method: "GET",
    options: {
      cacheName: "mm-catalog-api",
      expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 },
      cacheableResponse: { statuses: [0, 200] },
    },
  },
];
