import { whatsAppHref } from "@/components/WhatsAppButton";
import { canSpeak, speak, stopSpeaking } from "@/lib/speak";
import { MessageCircle, Volume2 } from "lucide-react";
import { useEffect } from "react";
import Sheet from "./Sheet";

const HOW_TO = "Toque na foto do que você quer comer e escolha o prato. Depois toque no botão de mais para colocar no pedido. Quando terminar, toque em Ver pedido, embaixo da tela.";

export default function HelpSheet({ phone, onClose }: { phone?: string | null; onClose: () => void }) {
  useEffect(() => stopSpeaking, []);
  const href = whatsAppHref(phone, "Olá! Vim pelo site do Comandiva e gostaria de tirar uma dúvida.");
  return <Sheet title="Ajuda" onClose={onClose}>
    {!canSpeak() && <p>{HOW_TO}</p>}
    <div className="sf-help">
      {canSpeak() && <button type="button" onClick={() => speak(HOW_TO)}><Volume2 />Ouvir como pedir</button>}
      {href && <a href={href} target="_blank" rel="noopener noreferrer"><MessageCircle />Falar no WhatsApp</a>}
    </div>
  </Sheet>;
}
