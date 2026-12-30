import ThemeMoon from "@/components/storefront/ThemeMoon";
import { ArrowLeft } from "lucide-react";

export default function TableHeader({ logoUrl, table, onBack }: { logoUrl?: string | null; table: { label: string; sector: string | null }; onBack?: () => void }) {
  return <header className="sf-head">
    <img className="sf-cover" src="/assets/pubx/hero-brand-burger-v2.webp" alt="" aria-hidden="true" fetchPriority="high" />
    {onBack && <button type="button" className="sf-back" aria-label="Voltar" onClick={onBack}><ArrowLeft /></button>}
    <div className="sf-brand"><img src={logoUrl || "/comandiva-icon.png"} alt="Logotipo do restaurante" /><div><h1>{table.label}</h1><p>{table.sector || "Salão"}</p></div></div>
    <ThemeMoon />
  </header>;
}
