import { Button } from "@/components/ui/button";
import { SOUND_TOGGLE_ATTRIBUTE, getSoundStatus, setSoundEnabled, subscribeToSound, type SoundStatus } from "@/lib/alertSound";
import { Volume2, VolumeX } from "lucide-react";
import { useSyncExternalStore } from "react";

const LABEL: Record<Exclude<SoundStatus, "unsupported">, string> = { ready: "Som ligado", blocked: "Ativar som", off: "Som desligado" };

/** Botão do cabeçalho escuro das telas da equipe (cozinha e painel de pedidos). */
export function SoundToggle() {
  const status = useSyncExternalStore(subscribeToSound, getSoundStatus);
  if (status === "unsupported") return null;
  const Icon = status === "ready" ? Volume2 : VolumeX;
  return <Button {...{ [SOUND_TOGGLE_ATTRIBUTE]: "" }} variant="outline" aria-pressed={status === "ready"} onClick={() => void setSoundEnabled(status !== "ready")} className={`h-9 rounded-lg bg-transparent text-xs hover:bg-[#30241d] hover:text-white ${status === "blocked" ? "border-amber-400 text-amber-300" : "border-[#665442] text-[#fffaf3]"}`}><Icon className="mr-1.5 h-4 w-4" />{LABEL[status]}</Button>;
}
