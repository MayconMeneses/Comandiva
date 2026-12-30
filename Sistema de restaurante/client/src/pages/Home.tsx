import OfflineNotice from "@/components/OfflineNotice";
import BottomBar from "@/components/storefront/BottomBar";
import CartSheet from "@/components/storefront/CartSheet";
import CategoryGrid from "@/components/storefront/CategoryGrid";
import CategoryView from "@/components/storefront/CategoryView";
import HelpSheet from "@/components/storefront/HelpSheet";
import MenuSheets from "@/components/storefront/MenuSheets";
import Offers from "@/components/storefront/Offers";
import StoreFooter from "@/components/storefront/StoreFooter";
import StoreHeader from "@/components/storefront/StoreHeader";
import { useCart } from "@/contexts/CartContext";
import { useCartDiscount } from "@/hooks/useCartDiscount";
import { useMenuNavigation } from "@/hooks/useMenuNavigation";
import { useMenuOrdering } from "@/hooks/useMenuOrdering";
import { useMenuTheme } from "@/hooks/useMenuTheme";
import { applyColorTheme } from "@/lib/applyColorTheme";
import type { MenuCategory } from "@/lib/menuTypes";
import { queryLoadState } from "@/lib/queryLoadState";
import { trpc } from "@/lib/trpc";
import "@/storefront.css";
import { useEffect } from "react";
import { useLocation } from "wouter";

export default function Home() {
  const [, setLocation] = useLocation();
  const { items, itemCount, subtotalCents } = useCart();
  const { discountCents } = useCartDiscount(items);
  const { theme } = useMenuTheme();
  const { categoryId, sheet, openCategory, goHome, openSheet, closeSheet } = useMenuNavigation();
  const settings = trpc.catalog.settings.useQuery();
  const catalog = trpc.catalog.list.useQuery();
  // As telas seguintes (checkout, acompanhamento) ainda usam as cores do restaurante.
  useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);
  const categories = (catalog.data ?? []) as MenuCategory[];
  const { added, openProduct, add, edit, openPromotion, quantityOf } = useMenuOrdering(categories, openSheet);

  const loadState = queryLoadState(settings, catalog);
  if (loadState === "offline") return <OfflineNotice />;
  if (loadState === "loading") return <div className="sf" data-tema={theme}><div className="sf-center" role="status"><span className="sf-spin" /><p>Preparando o cardápio…</p></div></div>;
  if (loadState === "error") return <div className="sf" data-tema={theme}><div className="sf-center" role="alert"><h1>Não foi possível abrir o cardápio.</h1><p>Atualize a página em alguns instantes.</p></div></div>;
  const inCategory = categories.some(category => category.id === categoryId);

  return <div className="sf" data-tema={theme}>
    <div className="sf-app">
      {!inCategory && <StoreHeader settings={settings.data} closed={!categories.length} />}
      {settings.data?.isAcceptingOrders === false && <p className="sf-notice">No momento não estamos recebendo novos pedidos. Volte em instantes.</p>}
      <main>
        {inCategory ? <CategoryView categories={categories} categoryId={categoryId!} quantityOf={quantityOf} onOpenCategory={openCategory} onOpenProduct={openProduct} onAdd={add} />
          : categories.length ? <><CategoryGrid categories={categories} onOpen={openCategory} /><Offers onOpenPromotion={openPromotion} onOpenEvent={event => openSheet({ kind: "event", event })} /></>
            : <section className="sf-empty"><h2>Estamos fechados no momento.</h2><p>Nada do cardápio está disponível agora{settings.data?.openingHours ? `. Funcionamos: ${settings.data.openingHours}` : ""}.</p></section>}
      </main>
      {!inCategory && <StoreFooter />}
    </div>
    <BottomBar itemCount={itemCount} totalCents={subtotalCents - discountCents} onHome={goHome} onSearch={() => openSheet({ kind: "search" })} onTrack={() => setLocation("/acompanhar")} onHelp={() => openSheet({ kind: "help" })} onCart={() => openSheet({ kind: "cart" })} />
    <MenuSheets sheet={sheet} categories={categories} added={added} onPick={product => openProduct(product)} onClose={closeSheet} />
    {sheet?.kind === "cart" && <CartSheet onClose={closeSheet} deliveryFeeCents={settings.data?.deliveryFeeCents ?? 0} minimumOrderCents={settings.data?.minimumOrderCents ?? 0} onEdit={edit} />}
    {sheet?.kind === "help" && <HelpSheet phone={settings.data?.phone} onClose={closeSheet} />}
  </div>;
}
