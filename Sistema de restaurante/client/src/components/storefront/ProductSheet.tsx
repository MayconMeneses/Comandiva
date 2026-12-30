import type { CartItem } from "@/contexts/CartContext";
import { useProductConfigurator } from "@/hooks/useProductConfigurator";
import { flyToCart } from "@/lib/flyToCart";
import { startingPrice } from "@/lib/menuSearch";
import type { MenuProduct } from "@/lib/menuTypes";
import { money } from "@/lib/money";
import { canSpeak, speak, spokenPrice, stopSpeaking } from "@/lib/speak";
import { Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import OptionGroup from "./OptionGroup";
import Photo from "./Photo";
import Quantity from "./Quantity";
import Sheet from "./Sheet";

export default function ProductSheet({ product, editingItem, onClose }: { product: MenuProduct; editingItem?: CartItem; onClose: () => void }) {
  const { quantity, setQuantity, selected, toggle, note, setNote, payable, save } = useProductConfigurator(product, editingItem);
  const [noteOpen, setNoteOpen] = useState(Boolean(editingItem?.note));
  const [warned, setWarned] = useState(false);
  useEffect(() => stopSpeaking, []);
  const missing = product.addonGroups.filter(group => {
    const count = group.options.filter(option => selected.includes(option.id)).length;
    return count < group.minSelections || count > group.maxSelections;
  });
  const price = startingPrice(product);
  const confirm = () => {
    if (missing.length) {
      setWarned(true);
      const group = document.getElementById(`grupo-${missing[0]!.id}`);
      group?.scrollIntoView?.({ block: "start", behavior: "smooth" });
      group?.querySelector("input")?.focus({ preventScroll: true });
      return;
    }
    save();
    flyToCart(document.querySelector(".sf-hero"));
    onClose();
  };
  const label = !product.available ? "Acabou por hoje" : missing.length ? `Escolha: ${missing[0]!.name}` : editingItem ? "Salvar" : "Adicionar";
  return <Sheet title={product.name} onClose={onClose} cover={<Photo src={product.imageUrl} alt={product.name} className="sf-hero" lazy={false} />}
    footer={<><Quantity value={quantity} onChange={value => setQuantity(Math.max(1, value))} /><button type="button" className="sf-main" disabled={!product.available} onClick={confirm}><span>{label}</span><span className="sf-num">{money(payable)}</span></button></>}>
    {product.description && <p>{product.description}</p>}
    {canSpeak() && <button type="button" className="sf-listen" onClick={() => speak(`${product.name}. ${product.description ?? ""} ${price.isMinimum ? "A partir de" : "Custa"} ${spokenPrice(price.cents)}.`)}><Volume2 />Ouvir</button>}
    {product.addonGroups.map(group => <OptionGroup key={group.id} group={group} product={product} selected={selected} onToggle={toggle} missing={warned && missing.includes(group)} />)}
    {noteOpen ? <label className="sf-note">Observação<textarea rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)} placeholder="Ex.: sem cebola" autoFocus={!editingItem} /></label> : <button type="button" className="sf-link" onClick={() => setNoteOpen(true)}>Escrever observação</button>}
  </Sheet>;
}
