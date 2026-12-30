import { Minus, Plus } from "lucide-react";

export default function Quantity({ value, onChange, of }: { value: number; onChange: (value: number) => void; of?: string }) {
  const suffix = of ? ` de ${of}` : "";
  return <div className="sf-qty"><button type="button" aria-label={`Diminuir quantidade${suffix}`} onClick={() => onChange(value - 1)}><Minus /></button><b className="sf-num" aria-live="polite">{value}</b><button type="button" aria-label={`Aumentar quantidade${suffix}`} onClick={() => onChange(value + 1)}><Plus /></button></div>;
}
