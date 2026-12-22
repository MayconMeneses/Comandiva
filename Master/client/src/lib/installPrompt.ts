import { useSyncExternalStore } from "react";

/** Evento do Chrome/Edge que permite abrir a janela de instalação por um botão (não existe no iPhone nem no Firefox). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
}

let pending: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function update(event: BeforeInstallPromptEvent | null) {
  pending = event;
  listeners.forEach(notify => notify());
}

// Ouvido no carregamento do módulo: o navegador pode avisar antes de o menu aparecer na tela.
// Só no painel: o módulo é carregado pelas telas dele, nunca pelo site comercial.
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  update(event as BeforeInstallPromptEvent);
});
window.addEventListener("appinstalled", () => update(null));

/** Já está aberto como aplicativo (janela própria), então não há o que instalar. */
export function isInstalledWindow(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** Função que abre a instalação do navegador, ou null quando ele não oferece (aí mostramos o passo a passo). */
export function useInstallPrompt(): (() => Promise<void>) | null {
  const event = useSyncExternalStore(
    notify => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => pending,
  );
  if (!event) return null;
  return async () => {
    // O navegador só aceita usar cada evento uma vez.
    update(null);
    await event.prompt();
  };
}
