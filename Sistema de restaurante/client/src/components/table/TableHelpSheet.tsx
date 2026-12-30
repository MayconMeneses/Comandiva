import Sheet from "@/components/storefront/Sheet";
import { canSpeak, speak, stopSpeaking } from "@/lib/speak";
import { BellRing, Volume2 } from "lucide-react";
import { useEffect } from "react";

const HOW_TO = "Toque na foto do que você quer comer e escolha o prato. Depois toque no botão de mais para colocar no pedido. Quando terminar, toque em Ver pedido, embaixo da tela, e em Enviar para a cozinha. Você pode pedir quantas vezes quiser. A conta fecha tudo junto no final.";

export default function TableHelpSheet({ waiterLabel, waiterDisabled, onCallWaiter, onClose }: { waiterLabel: string; waiterDisabled: boolean; onCallWaiter: () => void; onClose: () => void }) {
  useEffect(() => stopSpeaking, []);
  return <Sheet title="Precisa de ajuda?" onClose={onClose}>
    {!canSpeak() && <p>{HOW_TO}</p>}
    <div className="sf-help"><button type="button" disabled={waiterDisabled} onClick={onCallWaiter}><BellRing />{waiterLabel}</button>{canSpeak() && <button type="button" onClick={() => speak(HOW_TO)}><Volume2 />Ouvir como pedir</button>}</div>
  </Sheet>;
}
