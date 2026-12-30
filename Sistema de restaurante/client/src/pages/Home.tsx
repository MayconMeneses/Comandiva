import OfflineNotice from "@/components/OfflineNotice";
import BottomBar from "@/components/storefront/BottomBar";
import CartSheet from "@/components/storefront/CartSheet";
import CategoryGrid from "@/components/storefront/CategoryGrid";
import CategoryView from "@/components/storefront/CategoryView";
import EventSheet from "@/components/storefront/EventSheet";
import HelpSheet from "@/components/storefront/HelpSheet";
import Offers from "@/components/storefront/Offers";
import ProductSheet from "@/components/storefront/ProductSheet";
import PromotionSheet from "@/components/storefront/PromotionSheet";
import SearchSheet from "@/components/storefront/SearchSheet";
import StoreFooter from "@/components/storefront/StoreFooter";
import StoreHeader from "@/components/storefront/StoreHeader";
import { type CartItem, useCart } from "@/contexts/CartContext";
import { useCartDiscount } from "@/hooks/useCartDiscount";
import { useMenuNavigation } from "@/hooks/useMenuNavigation";
import { useMenuTheme } from "@/hooks/useMenuTheme";
import type { PromotionRecord } from "@/hooks/usePromotionPick";
import { applyColorTheme } from "@/lib/applyColorTheme";
import { flyToCart } from "@/lib/flyToCart";
import type { MenuCategory, MenuProduct } from "@/lib/menuTypes";
import { queryLoadState } from "@/lib/queryLoadState";
import { trpc } from "@/lib/trpc";
import "@/storefront.css";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";

export default function Home() {
  const [, setLocation] = useLocation();
  const { items, itemCount, subtotalCents, addItem } = useCart();
  const { discountCents } = useCartDiscount(items);
  const { theme } = useMenuTheme();
  const { categoryId, sheet, openCategory, goHome, openSheet, closeSheet } = useMenuNavigation();
  const [added, setAdded] = useState<string | null>(null);
  const settings = trpc.catalog.settings.useQuery();
  const catalog = trpc.catalog.list.useQuery();
  // As telas seguintes (checkout, acompanhamento) ainda usam as cores do restaurante.
  useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);
  useEffect(() => {
    const onUpdate = (event: Event) => setAdded((event as CustomEvent<{ name: string }>).detail.name);
    window.addEventListener("mm:cart-updated", onUpdate);
    return () => window.removeEventListener("mm:cart-updated", onUpdate);
  }, []);
  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(null), 2600);
    return () => window.clearTimeout(timer);
  }, [added]);

  const loadState = queryLoadState(settings, catalog);
  if (loadState === "offline") return <OfflineNotice />;
  if (loadState === "loading") return <div className="sf" data-tema={theme}><div className="sf-center" role="status"><span className="sf-spin" /><p>Preparando o cardápio…</p></div></div>;
  if (loadState === "error") return <div className="sf" data-tema={theme}><div className="sf-center" role="alert"><h1>Não foi possível abrir o cardápio.</h1><p>Atualize a página em alguns instantes.</p></div></div>;

  const categories = (catalog.data ?? []) as MenuCategory[];
  const products = categories.flatMap(category => category.products);
  const openProduct = (product: MenuProduct, editing?: CartItem) => openSheet({ kind: "product", product, editing });
  const add = (product: MenuProduct, image: Element | null) => {
    if (product.addonGroups.some(group => group.minSelections > 0)) { openProduct(product); return; }
    addItem({ productId: product.id, name: product.name, imageUrl: product.imageUrl, basePriceCents: product.priceCents, quantity: 1, addons: [] });
    flyToCart(image);
  };
  const edit = (item: CartItem) => {
    const product = products.find(candidate => candidate.id === item.productId);
    if (product) openProduct(product, item);
  };
  const openPromotion = (promotion: PromotionRecord) => {
    // Promoção de um prato só abre o próprio prato; combo mostra primeiro o que vem nele.
    const single = promotion.products.length === 1 ? products.find(product => product.id === promotion.products[0]!.id) : undefined;
    if (single) openProduct(single); else openSheet({ kind: "promotion", promotion });
  };
  const quantityOf = (productId: number) => items.filter(item => item.productId === productId).reduce((sum, item) => sum + item.quantity, 0);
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
    <div role="status">{added && <p className="sf-toast">{added} no pedido</p>}</div>
    {sheet?.kind === "product" && <ProductSheet key={`${sheet.product.id}-${sheet.editing?.id ?? "novo"}`} product={sheet.product} editingItem={sheet.editing} onClose={closeSheet} />}
    {sheet?.kind === "cart" && <CartSheet onClose={closeSheet} deliveryFeeCents={settings.data?.deliveryFeeCents ?? 0} minimumOrderCents={settings.data?.minimumOrderCents ?? 0} onEdit={edit} />}
    {sheet?.kind === "search" && <SearchSheet categories={categories} onPick={product => openProduct(product)} onClose={closeSheet} />}
    {sheet?.kind === "promotion" && <PromotionSheet promotion={sheet.promotion} categories={categories} onClose={closeSheet} />}
    {sheet?.kind === "event" && <EventSheet event={sheet.event} onClose={closeSheet} />}
    {sheet?.kind === "help" && <HelpSheet phone={settings.data?.phone} onClose={closeSheet} />}
  </div>;
}
