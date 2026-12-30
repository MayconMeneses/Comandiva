import { money } from "@/lib/money";
import { Banknote, CreditCard, QrCode, Smartphone } from "lucide-react";
import { useState } from "react";
import Choice from "./Choice";
import Field from "./Field";

export type PaymentMethod = "PIX" | "CASH" | "CARD_ON_DELIVERY" | "CARD_ONLINE";

export default function PaymentStep({ method, onMethod, pickup, available, checked, pixAutomatic, cpf, onCpf, changeFor, onChangeFor, changeError, totalCents, note, onNote }: {
  method: PaymentMethod; onMethod: (method: PaymentMethod) => void; pickup: boolean; available: { pix: boolean; cardOnline: boolean }; checked: boolean; pixAutomatic: boolean;
  cpf: string; onCpf: (value: string) => void; changeFor: string; onChangeFor: (value: string) => void; changeError: boolean; totalCents: number; note: string; onNote: (value: string) => void;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const options = [["PIX", "Pix", QrCode, available.pix], ["CARD_ON_DELIVERY", pickup ? "Cartão no balcão" : "Cartão na entrega", CreditCard, true], ["CASH", "Dinheiro", Banknote, true], ["CARD_ONLINE", "Cartão online", Smartphone, available.cardOnline]] as const;
  return <section className="sf-step"><h2>Como quer pagar?</h2>
    <div className="sf-choices">{options.map(([value, label, icon, enabled]) => <Choice key={value} icon={icon} label={label} selected={method === value} disabled={!enabled} note={!enabled && checked ? "Indisponível agora" : undefined} onSelect={() => onMethod(value)} />)}</div>
    {method === "CARD_ONLINE" && <p>Você digita o cartão na página segura do pagamento. Não guardamos o número.</p>}
    {method === "PIX" && <p>{pixAutomatic ? "O código Pix aparece na próxima tela." : "A chave Pix do restaurante aparece na próxima tela. A equipe confirma o pagamento."}</p>}
    {method === "PIX" && pixAutomatic && <div className="sf-fields"><Field id="cpf" label="CPF de quem vai pagar" wide required inputMode="numeric" placeholder="000.000.000-00" value={cpf} onChange={event => onCpf(event.target.value)} hint="O Mercado Pago exige para gerar o Pix." /></div>}
    {method === "CASH" && <div className="sf-fields"><Field id="change" label="Troco para quanto?" wide inputMode="decimal" placeholder="Ex.: 50,00" value={changeFor} onChange={event => onChangeFor(event.target.value)} hint="Deixe vazio se não precisa de troco.">{changeError && <p role="alert" className="sf-alert">O valor precisa ser igual ou maior que o total do pedido ({money(totalCents)}).</p>}</Field></div>}
    {noteOpen || note ? <div className="sf-fields"><label className="sf-note sf-field-wide">Observação para a cozinha<textarea id="note" rows={2} value={note} onChange={event => { setNoteOpen(true); onNote(event.target.value); }} autoFocus={noteOpen} /></label></div> : <button type="button" className="sf-link" onClick={() => setNoteOpen(true)}>Escrever observação</button>}
  </section>;
}
