import Field from "@/components/checkout/Field";
import TopBar from "@/components/storefront/TopBar";
import OrderSteps, { orderStageLabel } from "@/components/tracking/OrderSteps";
import { PixChargeCard, PixKeyCard, PixRegenerateCard } from "@/components/tracking/PixCards";
import { useMenuTheme } from "@/hooks/useMenuTheme";
import { money } from "@/lib/money";
import { isNetworkError } from "@/lib/offlineRetry";
import { loadOrderCodes } from "@/lib/savedCustomer";
import { trpc } from "@/lib/trpc";
import "@/storefront.css";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";

const RECEIVE: Record<string, string> = { DELIVERY: "Entrega", DINE_IN: "Mesa", PICKUP: "Retirada" };

export default function OrderTracking() {
  const [, setLocation] = useLocation();
  const { theme } = useMenuTheme();
  const initial = useMemo(() => new URLSearchParams(window.location.search), []);
  const [phone, setPhone] = useState(initial.get("telefone") ?? "");
  const [submitted, setSubmitted] = useState(Boolean(initial.get("telefone")));
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const normalizedPhone = phone.replace(/\D/g, "");
  const validPhone = normalizedPhone.length === 10 || normalizedPhone.length === 11;
  const query = trpc.order.track.useQuery({ phone: normalizedPhone, codes: loadOrderCodes(normalizedPhone) }, { enabled: submitted && validPhone, retry: false, refetchInterval: 15000 });
  const settings = trpc.catalog.settings.useQuery();
  // O servidor só devolve pedidos em andamento: "não encontrado" depois de já ter mostrado um significa que ele terminou.
  // O último estado (e um Pix antigo) não pode continuar na tela.
  const ended = query.error?.data?.code === "NOT_FOUND" && Boolean(query.data?.length);
  const orders = ended ? [] : query.data ?? [];
  const order = orders.find(item => item.id === selectedOrderId) ?? orders[0];
  const detail = order?.full ? order : null;
  const showForm = !ended && (!order || searching);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!validPhone) { setPhoneError("Informe um telefone válido com DDD e 10 ou 11 dígitos."); setSubmitted(false); return; }
    setPhoneError(null); setSubmitted(true); setSearching(false);
  };
  const searchAgain = () => { setPhone(""); setSubmitted(false); setSearching(true); };

  return <div className="sf" data-tema={theme}><div className="sf-app sf-pay">
    <TopBar title="Seu pedido" phone={settings.data?.phone} message="Olá! Quero ajuda com o meu pedido no Comandiva." onBack={() => setLocation("/")} />
    <main>
      {showForm && <section className="sf-step"><form onSubmit={submit} noValidate className="sf-find">
        <Field id="phone" label="Telefone usado no pedido" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={event => { setPhone(event.target.value); setSubmitted(false); setPhoneError(null); }} aria-invalid={Boolean(phoneError)} aria-describedby={phoneError ? "phone-error" : undefined} placeholder="(85) 99999-9999">{phoneError && <p id="phone-error" role="alert" className="sf-alert">{phoneError}</p>}</Field>
        <button type="submit" className="sf-main sf-main-center">Buscar pedido</button>
      </form></section>}
      {ended && <><p className="sf-info" role="status">Este pedido não está mais em andamento. Se ficou alguma dúvida, fale com o restaurante.</p><button type="button" className="sf-main sf-main-center" onClick={() => setLocation("/")}>Voltar ao cardápio</button><div className="sf-step"><button type="button" className="sf-link" onClick={searchAgain}>Buscar outro telefone</button></div></>}
      {query.error && !ended && <div className="sf-step"><p role="alert" className="sf-alert">{isNetworkError(query.error) ? "Sem conexão — a página atualiza sozinha assim que a internet voltar." : query.error.message}</p></div>}
      {query.isFetching && !order && !ended && <p className="sf-info" role="status">Procurando seu pedido…</p>}
      {orders.length > 1 && <section className="sf-step"><h2>Qual pedido?</h2><div className="sf-areas"><div>{orders.map(item => <button type="button" key={item.id} aria-pressed={item.id === order?.id} onClick={() => setSelectedOrderId(item.id)}><span>{orderStageLabel(item)}</span><small>{RECEIVE[item.fulfillmentType]}, {new Date(item.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small></button>)}</div></div></section>}
      {detail?.pixCharge && !detail.regeneratePixCode && <PixChargeCard key={detail.pixCharge.pixCopyPaste} pixCopyPaste={detail.pixCharge.pixCopyPaste} expiresAt={detail.pixCharge.expiresAt} totalCents={detail.totalCents} />}
      {detail?.regeneratePixCode && <PixRegenerateCard key={detail.id} publicCode={detail.regeneratePixCode} customerPhone={normalizedPhone} expired={detail.pixExpired} onGenerated={() => void query.refetch()} />}
      {detail?.pixManual && <PixKeyCard key={detail.id} pixKey={detail.pixManual.key} qrCodeUrl={detail.pixManual.qrCodeUrl} totalCents={detail.totalCents} />}
      {order && <OrderSteps key={order.id} order={order} />}
      {detail && <section className="sf-step"><h2>O que você pediu</h2>{detail.items.map(item => <div className="sf-extra" key={item.id}><span>{item.quantity}x {item.productName}</span><span className="sf-num">{money(item.lineTotalCents)}</span></div>)}<div className="sf-total"><span>Total</span><span className="sf-num">{money(detail.totalCents)}</span></div></section>}
      {order && !order.full && <p className="sf-info">Para sua privacidade, só com o telefone mostramos o andamento do pedido. Itens, valores e pagamento aparecem apenas no aparelho usado para fazer o pedido.</p>}
      {order && !showForm && <div className="sf-step"><button type="button" className="sf-link" onClick={searchAgain}>Buscar outro telefone</button></div>}
    </main>
  </div></div>;
}
