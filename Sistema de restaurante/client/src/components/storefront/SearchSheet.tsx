import { searchMenu, startingPrice } from "@/lib/menuSearch";
import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";
import { money } from "@/lib/money";
import { useState } from "react";
import Photo from "./Photo";
import Sheet from "./Sheet";

export default function SearchSheet({ categories, onPick, onClose }: { categories: MenuCategory[]; onPick: (product: MenuProduct) => void; onClose: () => void }) {
  const [term, setTerm] = useState("");
  const results = searchMenu(categories, term);
  return <Sheet title="Buscar" onClose={onClose} closeFirst={false}>
    <input className="sf-search" type="search" aria-label="Nome ou ingrediente" placeholder="Nome ou ingrediente" value={term} onChange={event => setTerm(event.target.value)} />
    <div style={{ minHeight: "50dvh" }}>
      {results.map(product => <button type="button" className="sf-result" key={product.id} onClick={() => onPick(product)}><Photo src={product.imageUrl} /><span>{product.name}</span><span className="sf-num">{money(startingPrice(product).cents)}</span></button>)}
      {term.trim() && !results.length && <p role="status" style={{ paddingTop: 16 }}>Nada com esse nome. Tente um ingrediente.</p>}
    </div>
  </Sheet>;
}
