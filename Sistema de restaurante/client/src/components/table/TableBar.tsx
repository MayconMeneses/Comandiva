import OrderButton from "@/components/storefront/OrderButton";
import { BellRing, LayoutGrid, ReceiptText, Search } from "lucide-react";

export default function TableBar({ itemCount, totalCents, onHome, onSearch, onHelp, onBill, onCart }: { itemCount: number; totalCents: number; onHome: () => void; onSearch: () => void; onHelp: () => void; onBill: () => void; onCart: () => void }) {
  return <div className="sf-bar">
    <OrderButton itemCount={itemCount} totalCents={totalCents} onClick={onCart} />
    <nav className="sf-tabs" aria-label="Principal">
      <button type="button" className="sf-tab" aria-current="page" onClick={onHome}><LayoutGrid />Cardápio</button>
      <button type="button" className="sf-tab" onClick={onSearch}><Search />Buscar</button>
      <button type="button" className="sf-tab" onClick={onHelp}><BellRing />Garçom</button>
      <button type="button" className="sf-tab" onClick={onBill}><ReceiptText />Conta</button>
    </nav>
  </div>;
}
