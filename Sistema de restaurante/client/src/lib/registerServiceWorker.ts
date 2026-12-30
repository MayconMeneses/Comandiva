type Callbacks = {
  onNeedRefresh?: () => void;
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistration | undefined) => void;
};

/**
 * Registro do Service Worker no modo "avisar antes de atualizar" (vite.config.ts, `registerType: "prompt"`). Faz o
 * mesmo que `virtual:pwa-register`, que exigiria o pacote `workbox-window` como dependência direta.
 *
 * Devolve a função do botão "Atualizar": manda a versão que está esperando assumir; a página recarrega quando ela assume.
 */
export function registerServiceWorker({ onNeedRefresh, onRegisteredSW }: Callbacks, dev: boolean = import.meta.env.DEV) {
  const container = typeof navigator === "undefined" ? undefined : navigator.serviceWorker;
  if (!container) return async () => undefined;
  // No `pnpm dev` o plugin serve o sw por outro endereço (`devOptions` no vite.config.ts).
  const swUrl = dev ? "/dev-sw.js?dev-sw" : "/sw.js";
  let registration: ServiceWorkerRegistration | undefined;
  // Na primeira instalação o sw também "assume" a página; só recarrega quando havia uma versão antes.
  let hadController = Boolean(container.controller);
  container.addEventListener("controllerchange", () => {
    if (hadController) window.location.reload();
    hadController = true;
  });

  const register = async () => {
    const current = await container.register(swUrl, { scope: "/", type: dev ? "module" : "classic" });
    registration = current;
    const offer = () => { if (container.controller && current.waiting) onNeedRefresh?.(); };
    const watch = (worker: ServiceWorker | null) => worker?.addEventListener("statechange", () => { if (worker.state === "installed") offer(); });
    current.addEventListener("updatefound", () => watch(current.installing));
    watch(current.installing);
    offer();
    onRegisteredSW?.(swUrl, current);
  };
  const start = () => { void register().catch(error => console.warn("Não foi possível registrar o app para uso sem internet:", error)); };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });

  return async () => {
    if (registration?.waiting) registration.waiting.postMessage({ type: "SKIP_WAITING" });
    else window.location.reload();
  };
}
