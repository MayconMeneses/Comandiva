import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { CATALOG_RUNTIME_CACHING, PWA_BRANDING } from "./pwa.config";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // Precacheia o app shell (JS/CSS/HTML já com hash do Vite) só —
      // fotos de produto (.jpg) ficam de fora de propósito, ver
      // `runtimeCaching` abaixo (cacheadas sob demanda, não no install).
      // A versão nova espera a pessoa tocar em "Atualizar" (components/UpdatePrompt.tsx): trocar o app por baixo de
      // uma tela aberta deixa o código antigo pedindo arquivos que já saíram do cache.
      registerType: "prompt",
      // O registro é o de client/src/lib/registerServiceWorker.ts (main.tsx).
      injectRegister: false,
      includeAssets: ["comandiva-icon.png"],
      manifest: {
        name: PWA_BRANDING.name,
        short_name: PWA_BRANDING.shortName,
        description: PWA_BRANDING.description,
        theme_color: PWA_BRANDING.themeColor,
        background_color: PWA_BRANDING.backgroundColor,
        display: "standalone",
        start_url: "/",
        scope: "/",
        lang: "pt-BR",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          // Mesmo desenho do icon-512, mas marcado "maskable" — os sistemas
          // operacionais que recortam o ícone (círculo/squircle) usam esta
          // versão em vez da normal. Gerado com margem de sobra ao redor do
          // símbolo justamente pra sobreviver a esse recorte.
          { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      // Ativa o Service Worker também no `pnpm dev` (por padrão só existe no
      // build de produção) — necessário pra poder verificar manifest/SW/
      // cache offline localmente, sem precisar de um build completo.
      devOptions: { enabled: true, type: "module" },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        globPatterns: ["**/*.{js,css,html,svg,ico,png,woff2}"],
        // Chunks exclusivos de equipe (nunca carregados no load inicial de
        // "/", graças ao React.lazy em App.tsx) — sem isso, o precache do
        // install baixava esses chunks em segundo plano pra QUALQUER
        // visitante anônimo do cardápio, reintroduzindo pela porta do Service
        // Worker o mesmo desperdício que o code-splitting resolveu no bundle
        // da página. TableSession (/mesa) e DataRights (/meus-dados) ficam de
        // fora desta lista de propósito — são rotas públicas de verdade, só
        // não fazem parte do load inicial.
        //
        // Admin-*.js e RestaurantOrders-*.js SAÍRAM da lista (Fase A do
        // offline-first do painel): pedido
        // explícito do dono é o admin funcionar offline depois de instalado
        // como app — sem pré-cachear o bundle, o app nem abre sem rede na
        // primeira tela. Kitchen-*.js já não estava nesta lista (já
        // pré-cacheado); os dois ficam alinhados com o mesmo comportamento
        // agora. O custo (bundle maior no install) só afeta quem de fato
        // instala o app como equipe/admin, não o visitante anônimo do
        // cardápio (que nunca navega pra essas rotas).
        globIgnores: ["**/SupportEntry-*.js", "**/TeamLoginCard-*.js"],
        // Cardápio é uma SPA (wouter) — toda navegação cai no mesmo
        // index.html; nunca deixar isso interceptar chamadas de API.
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          // --- Cardápio público (tRPC `catalog.*`), ver pwa.config.ts ----
          ...CATALOG_RUNTIME_CACHING,
          // --- Todo o resto da API — pedido, checkout, admin, painel ----
          // operacional, mesas, dados de cliente/LGPD, suporte. NUNCA
          // cacheado, nem como fallback offline: dado teimosamente sempre
          // fresco é o requisito de segurança aqui (status de pedido
          // errado ou carrinho desatualizado tem custo real). Regra
          // redundante de propósito com "não registrar nada" — deixa a
          // intenção explícita no código em vez de depender do
          // comportamento padrão do Workbox (não interceptar o que não
          // bate em nenhuma rota).
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/api/trpc/"),
            handler: "NetworkOnly",
          },
          // --- Imagens de produto/categoria -------------------------------
          // Mesma origem (client/public/assets) ou origem separada (MinIO,
          // via S3_PUBLIC_BASE_URL) — cache-first, porque upload novo troca
          // de nome de arquivo (hash aleatório, ver server/storage.ts:
          // appendHashSuffix), então o mesmo nome nunca muda de conteúdo.
          {
            urlPattern: ({ request }) => request.destination === "image",
            handler: "CacheFirst",
            options: {
              cacheName: "mm-images",
              expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    host: true,
    allowedHosts: ["localhost", "127.0.0.1"],
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
