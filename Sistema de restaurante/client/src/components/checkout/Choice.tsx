import type { LucideIcon } from "lucide-react";

/** Escolha por figura: um toque, com a marcada bem visível. */
export default function Choice({ icon: Icon, label, selected, disabled, note, onSelect }: { icon: LucideIcon; label: string; selected: boolean; disabled?: boolean; note?: string; onSelect: () => void }) {
  return <button type="button" className="sf-choice" aria-pressed={selected} disabled={disabled} onClick={onSelect}><Icon /><span>{label}</span>{note && <small>{note}</small>}</button>;
}
