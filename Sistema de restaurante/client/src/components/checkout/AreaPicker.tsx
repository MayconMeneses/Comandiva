import { money } from "@/lib/money";
import { MapPin } from "lucide-react";

type Route = { id: number; name: string; deliveryFeeCents: number; estimatedDeliveryMin: number; estimatedDeliveryMax: number };

/** Área de entrega achada pelo bairro; a lista só aparece quando não deu para achar sozinho. */
export default function AreaPicker({ selected, fix, open, title, candidates, onOpen, onClose, onChoose }: { selected?: Route; fix: { from: string; to: string } | null; open: boolean; title: string; candidates: Route[]; onOpen: () => void; onClose?: () => void; onChoose: (id: number) => void }) {
  return <>
    {selected && <div className="sf-box" data-good="true" role="status">
      <MapPin /><div>{fix && <p>Ajustamos o bairro de "{fix.from}" para "{fix.to}".</p>}<p><strong>{selected.name}</strong></p><p>Entrega {money(selected.deliveryFeeCents)}, em {selected.estimatedDeliveryMin} a {selected.estimatedDeliveryMax} min</p>{!open && <button type="button" className="sf-link" onClick={onOpen}>Não é essa área</button>}</div></div>}
    {open && <div className="sf-areas"><p>{title}</p><div>{candidates.map(route => <button type="button" key={route.id} aria-pressed={selected?.id === route.id} onClick={() => onChoose(route.id)}><span>{route.name}</span><span className="sf-num">{money(route.deliveryFeeCents)}</span></button>)}</div>{onClose && <button type="button" className="sf-link" onClick={onClose}>Fechar</button>}</div>}
  </>;
}
