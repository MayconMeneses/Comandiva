import { Bike, LayoutGrid, Search, Volume2 } from "lucide-react";
import OrderButton from "./OrderButton";

export default function BottomBar({ itemCount, totalCents, onHome, onSearch, onTrack, onHelp, onCart }: { itemCount: number; totalCents: number; onHome: () => void; onSearch: () => void; onTrack: () => void; onHelp: () => void; onCart: () => void }) {
  return <div className="sf-bar">
    <OrderButton itemCount={itemCount} totalCents={totalCents} onClick={onCart} />
    <nav className="sf-tabs" aria-label="Principal">
      <button type="button" className="sf-tab" aria-current="page" onClick={onHome}><LayoutGrid />Cardápio</button>
      <button type="button" className="sf-tab" onClick={onSearch}><Search />Buscar</button>
      <button type="button" className="sf-tab" onClick={onTrack}><Bike />Acompanhar</button>
      <button type="button" className="sf-tab" onClick={onHelp}><Volume2 />Ajuda</button>
    </nav>
  </div>;
}
