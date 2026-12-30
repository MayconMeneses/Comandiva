import { money } from "@/lib/money";
import type { MenuProduct } from "@/lib/menuTypes";
import { Check } from "lucide-react";
import { useState } from "react";
import Photo from "./Photo";

type Group = MenuProduct["addonGroups"][number];
const VISIBLE = 3;
const isSize = (group: Group) => group.maxSelections === 1 && /tamanho|porç/i.test(group.name);

function rule(group: Group) {
  if (group.minSelections > 0) return group.minSelections === group.maxSelections ? `escolha ${group.minSelections}` : `escolha de ${group.minSelections} a ${group.maxSelections}`;
  return group.maxSelections > 1 && group.maxSelections < group.options.length ? `se quiser, até ${group.maxSelections}` : "se quiser";
}

/** Um grupo de escolhas em cartões. Os opcionais mostram três e guardam o resto em "Mais opções". */
export default function OptionGroup({ group, product, selected, onToggle, missing }: { group: Group; product: MenuProduct; selected: number[]; onToggle: (optionId: number, group: Group) => void; missing: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const options = group.options.filter(option => option.available);
  // Opção já escolhida nunca fica escondida: o cliente precisa ver o que está pagando.
  const shown = group.minSelections > 0 || expanded ? options : options.filter((option, position) => position < VISIBLE || selected.includes(option.id));
  const prices = [...new Set(options.map(option => option.priceCents))].sort((a, b) => a - b);
  // Só desenha tamanhos quando cada um tem um preço próprio; senão a figura poderia enganar.
  const drawSizes = isSize(group) && options.length > 1 && prices.length === options.length && Boolean(product.imageUrl);
  const height = (cents: number) => 46 + (44 * prices.indexOf(cents)) / (prices.length - 1);
  return <fieldset className="sf-group" id={`grupo-${group.id}`} data-missing={missing}><legend>{group.name}<span>{rule(group)}</span></legend>
    <div className="sf-options">{shown.map(option => <label className="sf-option" key={option.id}>
      <input type={group.maxSelections === 1 && group.minSelections > 0 ? "radio" : "checkbox"} name={`grupo-${group.id}`} checked={selected.includes(option.id)} onChange={() => onToggle(option.id, group)} />
      {drawSizes && <span className="sf-size"><Photo src={product.imageUrl} style={{ height: height(option.priceCents) }} /></span>}
      <b className="sf-check"><Check /></b><span>{option.name}</span><span className="sf-num">{option.priceCents ? `+ ${money(option.priceCents)}` : "Incluso"}</span></label>)}</div>
    {shown.length < options.length && <button type="button" className="sf-link" onClick={() => setExpanded(true)}>Mais opções</button>}
  </fieldset>;
}
