import { isInstalledWindow, useInstallPrompt } from "@/lib/installPrompt";
import { useState } from "react";

function installSteps(): string {
  const agent = navigator.userAgent;
  if (/iPhone|iPad/.test(agent)) return "No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início.";
  if (/Android/.test(agent)) return "No Chrome, abra o menu de três pontos e toque em Instalar aplicativo ou Adicionar à tela inicial.";
  return "No Chrome ou no Edge, clique no ícone de instalar no fim da barra de endereço. Se ele não aparecer, veja se o Painel Master já está instalado.";
}

/** Botão do menu para instalar o Painel Master no computador ou no celular. Some quando já está aberto como aplicativo. */
export function InstallApp() {
  const install = useInstallPrompt();
  const [showSteps, setShowSteps] = useState(false);
  if (isInstalledWindow()) return null;

  return (
    <div>
      <button
        type="button"
        aria-expanded={install ? undefined : showSteps}
        onClick={() => (install ? void install() : setShowSteps(shown => !shown))}
        className="w-full rounded-lg px-3 py-3 text-left text-sm font-medium text-ink-soft hover:bg-paper md:py-2"
      >
        Instalar aplicativo
      </button>
      {!install && showSteps ? <p role="status" className="px-3 pb-2 text-xs text-ink-soft">{installSteps()}</p> : null}
    </div>
  );
}
