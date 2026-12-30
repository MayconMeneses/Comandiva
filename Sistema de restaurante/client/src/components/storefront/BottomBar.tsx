import { money } from "@/lib/money";
import { Bike, LayoutGrid, Search, ShoppingBag, Volume2 } from "lucide-react";

export default function BottomBar({ itemCount, totalCents, onHome, onSearch, onTrack, onHelp, onCart }: { itemCount: number; totalCents: number; onHome: () => void; onSearch: () => void; onTrack: () => void; onHelp: () => void; onCart: () => void }) {
  return <div className="sf-bar">
    {itemCount > 0 && <button type="button" className="sf-order" onClick={onCart}><span className="sf-bag" key={itemCount}><ShoppingBag /><b>{itemCount}</b></span><span>Ver pedido</span><span className="sf-num">{money(totalCents)}</span></button>}
    <nav className="sf-tabs" aria-label="Principal">
      <button type="button" className="sf-tab" aria-current="page" onClick={onHome}><LayoutGrid />Cardápio</button>
      <button type="button" className="sf-tab" onClick={onSearch}><Search />Buscar</button>
      <button type="button" className="sf-tab" onClick={onTrack}><Bike />Acompanhar</button>
      <button type="button" className="sf-tab" onClick={onHelp}><Volume2 />Ajuda</button>
    </nav>
  </div>;
}
