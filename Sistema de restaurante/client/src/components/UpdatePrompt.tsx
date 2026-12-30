import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";

type RegisterServiceWorker = (options: {
  onNeedRefresh?: () => void;
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistration | undefined) => void;
}) => (reloadPage?: boolean) => Promise<void>;

/** Painel e cozinha ficam abertos o dia inteiro: sem perguntar de tempos em tempos, o navegador não vê a versão nova. */
export const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

/**
 * Aviso de versão nova do app instalado/aberto. `register` é o `registerServiceWorker` de lib/ (main.tsx).
 */
export default function UpdatePrompt({ register }: { register: RegisterServiceWorker }) {
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const updateRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (updateRef.current) return;
    updateRef.current = register({
      onNeedRefresh: () => {
        // A TV da cozinha é só para olhar (sem mouse nem toque): aplica a versão nova sozinha.
        if (window.location.pathname.startsWith("/cozinha/tv")) void updateRef.current?.(true);
        else setNeedsRefresh(true);
      },
      onRegisteredSW: (_swUrl, registration) => {
        if (!registration) return;
        setInterval(() => { if (navigator.onLine) void registration.update().catch(() => undefined); }, UPDATE_CHECK_INTERVAL_MS);
      },
    });
  }, [register]);

  if (!needsRefresh) return null;
  return <div role="status" className="fixed left-1/2 top-2 z-[60] flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-[#e9c98f] bg-[#17120e] px-4 py-2 text-sm font-semibold text-[#fffaf3] shadow-xl">
    <span>Nova versão disponível.</span>
    <Button type="button" size="sm" onClick={() => void updateRef.current?.(true)} className="h-8 rounded-lg bg-primary hover:bg-primary-hover">Atualizar</Button>
  </div>;
}
