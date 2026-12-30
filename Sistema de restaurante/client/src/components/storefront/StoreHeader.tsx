import ThemeMoon from "./ThemeMoon";

type HeaderSettings = { logoUrl?: string | null; openingHours?: string | null; isAcceptingOrders?: boolean; estimatedDeliveryMin?: number; estimatedDeliveryMax?: number };

export default function StoreHeader({ settings, closed }: { settings: HeaderSettings | undefined; closed: boolean }) {
  const paused = settings?.isAcceptingOrders === false;
  return <header className="sf-head">
    <img className="sf-cover" src="/assets/pubx/hero-brand-burger-v2.webp" alt="" aria-hidden="true" fetchPriority="high" />
    <div className="sf-brand">
      <img src={settings?.logoUrl || "/comandiva-icon.png"} alt="Logotipo Comandiva" />
      <div><h1>Comandiva</h1><p><b data-closed={closed || paused}>{closed ? "Fechado agora" : paused ? "Pedidos pausados" : "Aberto"}</b>{settings?.openingHours ? ` · ${settings.openingHours}` : ""}</p>{Boolean(settings?.estimatedDeliveryMax) && <p>Entrega em {settings!.estimatedDeliveryMin} a {settings!.estimatedDeliveryMax} min</p>}</div>
    </div>
    <ThemeMoon />
  </header>;
}
