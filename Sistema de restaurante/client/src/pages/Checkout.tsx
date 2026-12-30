import { useCart } from "@/contexts/CartContext";
import AddressFields from "@/components/checkout/AddressFields";
import AreaPicker from "@/components/checkout/AreaPicker";
import Choice from "@/components/checkout/Choice";
import Field from "@/components/checkout/Field";
import OrderSummary from "@/components/checkout/OrderSummary";
import PaymentStep, { type PaymentMethod } from "@/components/checkout/PaymentStep";
import { whatsAppHref } from "@/components/WhatsAppButton";
import { useMenuTheme } from "@/hooks/useMenuTheme";
import { money } from "@/lib/money";
import "@/storefront.css";
import { loadOrderCodes, loadSavedCustomer, saveCustomer, saveOrderCode } from "@/lib/savedCustomer";
import { trpc } from "@/lib/trpc";
import { applyColorTheme } from "@/lib/applyColorTheme";
import { generateClientId } from "@/lib/randomId";
import { isNetworkError, isRetryingOffline, offlineResilienceMutationOptions, orderMutationRetryDelay, shouldRetryOrderMutation } from "@/lib/offlineRetry";
import { calculateLocalPrice } from "@/lib/localPriceCalculator";
import { clearPendingOrder, findPendingCheckoutOperationId, persistPendingOrder, resumeOrCreateOperationId, PENDING_ORDER_SCHEMA_VERSION, PENDING_ORDER_WINDOW_MS } from "@/lib/pendingOrderQueue";
import { useStaleRetryWarning } from "@/hooks/useStaleRetryWarning";
import { OfflineRetryNotice } from "@/components/OfflineRetryNotice";
import { MutationErrorNotice } from "@/components/MutationErrorNotice";
import { addressMatchesRoute, findBestRouteMatch } from "@shared/orderDomain";
import { cityFromRestaurantAddress } from "@shared/restaurantCity";
import { ArrowLeft, Bike, Check, MessageCircle, ShoppingBag, Store } from "lucide-react";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";

const digits = (value: string) => value.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
const phoneMask = (value: string) => { const p = digits(value); return p.length <= 10 ? p.replace(/(\d{2})(\d{0,4})(\d{0,4})/, (_, a, b, c) => `(${a}${b ? `) ${b}` : ""}${c ? `-${c}` : ""}`) : p.replace(/(\d{2})(\d{0,5})(\d{0,4})/, (_, a, b, c) => `(${a}) ${b}${c ? `-${c}` : ""}`); };

const cpfMask = (value: string) => { const digitsOnly = value.replace(/\D/g, "").slice(0, 11); return digitsOnly.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2"); };

export default function Checkout() {
  const [, setLocation] = useLocation(); const { items, subtotalCents, clearCart } = useCart();
  const [fulfillmentType, setFulfillmentType] = useState<"DELIVERY" | "PICKUP">("DELIVERY"); const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("PIX"); const settings = trpc.catalog.settings.useQuery(); const { theme } = useMenuTheme(); useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);
  // Retry automático/fila de pedido pendente é recurso de plano (Profissional+,
  // ver catalog.settings) — client/src/lib/offlineRetry.ts::offlineResilienceMutationOptions.
  const offlineResilienceEnabled = Boolean(settings.data?.offlineResilienceEnabled);
  // Checkout dinâmico (nunca oferecer uma forma de pagamento que o gateway
  // configurado não sabe processar de verdade — ver PaymentProvider.getCapabilities).
  const capabilities = trpc.order.paymentCapabilities.useQuery();
  const [phone, setPhone] = useState(""); const [name, setName] = useState(""); const [note, setNote] = useState(""); const [changeFor, setChangeFor] = useState(""); const [cpf, setCpf] = useState(""); const [deliveryRouteId, setDeliveryRouteId] = useState<number | undefined>();
  const [address, setAddress] = useState({ postalCode: "", street: "", number: "", complement: "", neighborhood: "", city: "", state: "", reference: "" });
  const restaurantCity = useMemo(() => cityFromRestaurantAddress(settings.data?.address), [settings.data?.address]);
  useEffect(() => { setAddress(current => (current.city || current.state ? current : { ...current, ...restaurantCity })); }, [restaurantCity]);
  // Resposta a "É você?": nada salvo no aparelho é preenchido antes do "sim".
  const [identity, setIdentity] = useState<"ask" | "yes" | "no">("ask");
  // Assim que o cliente digita o bairro, a rota é detectada sozinha (ver
  // findBestRouteMatch, shared/orderDomain.ts) — ele só escolhe manualmente
  // se a detecção automática não conseguir resolver (bairro ambíguo entre
  // duas rotas, ou nenhuma rota cobre o que foi digitado). Uma vez que o
  // cliente escolhe manualmente, a detecção automática para de tentar
  // sobrescrever a escolha dele pro resto do checkout.
  const [autoDetectDisabled, setAutoDetectDisabled] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lastAutoFix, setLastAutoFix] = useState<{ from: string; to: string } | null>(null);
  const deliveryRoutes = trpc.catalog.deliveryRoutes.useQuery();
  // useMemo pra manter a referência estável entre renders — sem isso,
  // `?? []` cria um array novo toda vez que deliveryRoutes.data ainda não
  // resolveu, fazendo o useMemo de routeMatch logo abaixo recalcular à toa
  // a cada render enquanto carrega.
  const activeRoutes = useMemo(() => deliveryRoutes.data ?? [], [deliveryRoutes.data]);
  const selectedRoute = activeRoutes.find(route => route.id === deliveryRouteId); const routeRequired = fulfillmentType === "DELIVERY" && activeRoutes.length > 0;
  const routeMatch = useMemo(() => (routeRequired ? findBestRouteMatch(activeRoutes, address.neighborhood, address.city) : { confidence: "none" as const }), [routeRequired, activeRoutes, address.neighborhood, address.city]);
  useEffect(() => {
    if (autoDetectDisabled) return;
    if (routeMatch.confidence === "exact") {
      setDeliveryRouteId(routeMatch.route.id);
      // Depois de uma correção por digitação, o próximo render já bate exato
      // (o texto virou a forma corrigida) — sem esse "current.to" abaixo, o
      // aviso "ajustamos o bairro" seria apagado antes do cliente conseguir
      // ler. Só limpa quando o texto muda pra algo diferente do que corrigimos.
      setLastAutoFix(current => (current && current.to === address.neighborhood ? current : null));
    }
    else if (routeMatch.confidence === "fuzzy") {
      setLastAutoFix({ from: address.neighborhood, to: routeMatch.correctedNeighborhood });
      setDeliveryRouteId(routeMatch.route.id);
      setAddress(current => (current.neighborhood === routeMatch.correctedNeighborhood ? current : { ...current, neighborhood: routeMatch.correctedNeighborhood }));
    } else { setLastAutoFix(null); setDeliveryRouteId(undefined); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeMatch, autoDetectDisabled]);
  const showPicker = pickerOpen || ((routeMatch.confidence === "ambiguous" || routeMatch.confidence === "none") && !deliveryRouteId && address.neighborhood.trim().length >= 3);
  const pickerCandidates = routeMatch.confidence === "ambiguous" ? routeMatch.candidates : activeRoutes;
  const chooseRouteManually = (routeId: number) => {
    setDeliveryRouteId(routeId);
    setAutoDetectDisabled(true);
    setPickerOpen(false);
    setLastAutoFix(null);
    // A lista de reserva só aparece quando o texto digitado não bateu com
    // nenhuma rota — sem isso, o bairro digitado continuaria sem coincidir
    // com a rota escolhida na hora de finalizar (mesma checagem que o
    // servidor também faz, ver addressMatchesRoute em shared/orderDomain.ts).
    const chosen = activeRoutes.find(route => route.id === routeId);
    if (chosen) setAddress(current => ({ ...current, neighborhood: chosen.name }));
  };
  const addressLooksOutOfRoute = fulfillmentType === "DELIVERY" && Boolean(selectedRoute) && Boolean(address.neighborhood || address.city) && !addressMatchesRoute(selectedRoute, address);
  const normalizedPhone = digits(phone); const cartInput = useMemo(() => ({ items: items.map(item => ({ productId: item.productId, quantity: item.quantity, addonOptionIds: item.addons.map(addon => addon.id), note: item.note })), fulfillmentType, deliveryRouteId: fulfillmentType === "DELIVERY" ? deliveryRouteId : undefined }), [items, fulfillmentType, deliveryRouteId]);
  // Quem já pediu neste aparelho não redigita nome e endereço (lib/savedCustomer.ts).
  const saved = useMemo(() => loadSavedCustomer(normalizedPhone), [normalizedPhone]);
  const preview = trpc.order.preview.useQuery(cartInput, { enabled: items.length > 0 && !deliveryRoutes.isLoading && (!routeRequired || Boolean(deliveryRouteId)), retry: false });
  // Fase 1 do offline-first:
  // mesma query que o cardápio já usa — cai sob o cache existente de "catalog.*"
  // (catalogPersistence.ts) de graça, sem mudança de infra. Usada só pra calcular o
  // preço local quando `preview` falha por queda de rede (ver `total`/`previewNetworkError`
  // abaixo).
  const promotions = trpc.catalog.promotions.useQuery();
  // retry/retryDelay: cobre a conexão caindo NO MEIO da requisição — já são
  // idempotentes por outro motivo (idempotencyKey determinístico no gateway,
  // ver server/routers/order.ts createCardPayment/createPixPayment), então
  // tentar de novo sozinho é seguro. Se a queda for mais longa, o React Query
  // já pausa e retoma sozinho quando a conexão volta (mecanismo nativo,
  // networkMode: 'online' por padrão) — ver client/src/lib/offlineRetry.ts.
  const createCardPayment = trpc.order.createCardPayment.useMutation({ retry: shouldRetryOrderMutation, retryDelay: orderMutationRetryDelay });
  const createPixPayment = trpc.order.createPixPayment.useMutation({ retry: shouldRetryOrderMutation, retryDelay: orderMutationRetryDelay });
  // Chave de idempotência: estável entre cliques repetidos do MESMO pedido
  // (retry seguro se a resposta se perder no caminho), regenerada só depois
  // de um sucesso — ver comentário em insertPricedOrder (server/routers/order.ts).
  // A semente reusa uma pendência salva (F5 com pedido pausado) em vez de
  // sempre gerar um id novo — ver client/src/lib/pendingOrderQueue.ts.
  const operationIdRef = useRef(offlineResilienceEnabled ? resumeOrCreateOperationId({ type: "order.create", screen: "checkout" }) : generateClientId());
  // Teto de tempo pro retry em memória da Fase 3 estrita (mutations do React
  // Query não suportam cancelamento — só dá pra avisar, não matar a
  // tentativa). Mesmo Date.now() usado no onMutate abaixo pro
  // persistPendingOrder, pra não ter duas fontes de verdade sobre quando a
  // tentativa começou — ver client/src/hooks/useStaleRetryWarning.ts.
  const startedAtRef = useRef<number | null>(null);
  const createOrder = trpc.order.create.useMutation({
    ...offlineResilienceMutationOptions(offlineResilienceEnabled),
    // onMutate roda sempre, síncrono, antes do React Query decidir se a
    // mutation sai ou pausa por estar offline — grava o suficiente pra
    // sobreviver fechar a aba, sem depender de beforeunload (não confiável
    // em mobile). onSettled (sucesso OU erro definitivo) limpa a entrada. Só
    // persiste quando o plano tem o recurso — sem isso, quem não tem o
    // recurso gravaria uma fila que nunca vai adiantar (a mutation nem pausa
    // mais, networkMode:'always').
    onMutate: variables => {
      if (!offlineResilienceEnabled) return;
      const now = Date.now();
      startedAtRef.current = now;
      persistPendingOrder({ type: "order.create", screen: "checkout", payload: variables, createdAt: now, itemCount: items.length, schemaVersion: PENDING_ORDER_SCHEMA_VERSION });
    },
    onSettled: () => { startedAtRef.current = null; if (offlineResilienceEnabled) clearPendingOrder({ type: "order.create", screen: "checkout" }); },
    onSuccess: (result, order) => {
    saveCustomer({ ...order.customer, address: order.address && { ...address, ...order.address } }, { keepAddress: identity !== "no" });
    saveOrderCode(order.customer.phone, result.publicCode);
    operationIdRef.current = generateClientId();
    clearCart();
    // onSuccess roda mesmo se o cliente já tiver navegado pra outra tela
    // enquanto o pedido estava pausado/tentando de novo (offline) — esse
    // toast é o único sinal de confirmação nesse caso, já que o setLocation
    // abaixo pode não significar nada pra quem já saiu da tela. Se a
    // confirmação demorou mais que PENDING_ORDER_WINDOW_MS, o texto avisa
    // que o valor pode ter mudado em vez de soar como se nada tivesse
    // acontecido (mesmo risco de priceOrder que já motivou essa janela).
    toast.success(startedAtRef.current !== null && Date.now() - startedAtRef.current > PENDING_ORDER_WINDOW_MS ? `Pedido ${result.publicCode} confirmado após uma queda de conexão longa — confira os detalhes, o valor pode ter mudado.` : `Pedido ${result.publicCode} confirmado.`);
    if (paymentMethod === "CARD_ONLINE") {
      createCardPayment.mutate({ publicCode: result.publicCode, customerPhone: normalizedPhone }, {
        onSuccess: payment => { window.location.href = payment.redirectUrl; },
        onError: () => { setLocation(`/acompanhar?telefone=${normalizedPhone}`); },
      });
      return;
    }
    if (paymentMethod === "PIX" && capabilities.data?.pix) {
      // O pedido já existe independente do Pix dar certo aqui — se a geração
      // falhar (gateway fora do ar etc.), o pedido continua indo pra
      // acompanhamento normalmente; a equipe consegue seguir o pedido pelo
      // meio de pagamento de sempre, sem travar o cliente no checkout.
      createPixPayment.mutate({ publicCode: result.publicCode, customerPhone: normalizedPhone, payerCpf: digits(cpf) }, {
        onSettled: () => setLocation(`/acompanhar?telefone=${normalizedPhone}`),
      });
      return;
    }
    setLocation(`/acompanhar?telefone=${normalizedPhone}`);
  } });
  const createOrderStale = useStaleRetryWarning(isRetryingOffline(createOrder), startedAtRef.current);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  // Se o gateway ativo não suportar Pix, o botão nem aparece — sem isso, o
  // cliente ficava com "Pix" selecionado por baixo dos panos (valor inicial
  // do estado) sem conseguir ver ou trocar, e o submit tentava criar uma
  // cobrança que o provider não sabe gerar.
  // Pix vale com cobrança automática do gateway OU com a chave Pix cadastrada; cartão online só com o gateway conectado.
  const pixAvailable = Boolean(capabilities.data?.pix || capabilities.data?.pixKey); const cardOnlineAvailable = Boolean(capabilities.data?.card); const pixAutomatic = Boolean(capabilities.data?.pix);
  useEffect(() => { if (!capabilities.data) return; if ((paymentMethod === "PIX" && !pixAvailable) || (paymentMethod === "CARD_ONLINE" && !cardOnlineAvailable)) setPaymentMethod("CASH"); }, [paymentMethod, capabilities.data, pixAvailable, cardOnlineAvailable]);
  const askingIdentity = Boolean(saved) && identity === "ask";
  const emptyAddress = { postalCode: "", street: "", number: "", complement: "", neighborhood: "", ...restaurantCity, reference: "" };
  useEffect(() => { setIdentity("ask"); }, [normalizedPhone]);
  // "Não" deixa o que a pessoa já digitou; "Sim" preenche com o que está salvo.
  const confirmIdentity = (isSame: boolean) => {
    setIdentity(isSame ? "yes" : "no");
    if (!isSame || !saved) return;
    setName(saved.name);
    if (saved.address) setAddress(saved.address);
  };
  // Trocou o telefone depois do "sim": os dados preenchidos eram do anterior.
  const changePhone = (value: string) => {
    if (identity === "yes" && digits(value) !== normalizedPhone) { setName(""); setAddress(emptyAddress); }
    setPhone(value);
  };
  // Fase 1 do offline-first: `preview` falhando por queda de rede não pode
  // deixar o cliente travado sem conseguir nem ver o total nem confirmar o
  // pedido — `createOrder` abaixo já sabe pausar/retomar sozinho quando
  // `offline_resilience` está ativo (hoje todos os planos, desde 2026-10-01;
  // mesmo mecanismo já provado no admin, Fases A/B/C). `localPrice` só entra quando o preço ao vivo genuinamente
  // falhou por rede (nunca mascara um erro de negócio real, tipo produto
  // indisponível, como se fosse "calculado offline").
  const previewNetworkError = Boolean(preview.error) && isNetworkError(preview.error);
  const localPrice = useMemo(() => {
    if (!previewNetworkError || !promotions.data || !settings.data) return null;
    const deliveryFeeCents = fulfillmentType === "DELIVERY" ? (selectedRoute?.deliveryFeeCents ?? settings.data.deliveryFeeCents) : 0;
    return calculateLocalPrice({
      items: items.map(item => ({ productId: item.productId, quantity: item.quantity, unitPriceCents: item.basePriceCents + item.addons.reduce((sum, addon) => sum + addon.priceCents, 0) })),
      deliveryFeeCents,
      minimumOrderCents: settings.data.minimumOrderCents,
      promotions: promotions.data,
    });
  }, [previewNetworkError, promotions.data, settings.data, fulfillmentType, selectedRoute, items]);
  // Só bloqueia de verdade quando não tem NADA confiável pra mostrar: erro de
  // negócio real (nunca é network error), ou queda de rede sem cache de
  // catálogo ainda (1ª visita já offline, antes de nunca ter carregado
  // online) ou carrinho abaixo do mínimo mesmo no cálculo local.
  const previewBlockingError = Boolean(preview.error) && !(previewNetworkError && localPrice?.ok);
  const deliveryFee = fulfillmentType === "DELIVERY" ? (preview.data?.deliveryFeeCents ?? (localPrice?.ok ? localPrice.deliveryFeeCents : selectedRoute?.deliveryFeeCents ?? settings.data?.deliveryFeeCents ?? 0)) : 0;
  const discountCents = preview.data?.discountCents ?? (localPrice?.ok ? localPrice.discountCents : 0);
  const total = preview.data?.totalCents ?? (localPrice?.ok ? localPrice.totalCents : subtotalCents + deliveryFee);
  if (!items.length) return <div className="sf" data-tema={theme}><div className="sf-center"><ShoppingBag /><h1>Seu pedido está vazio.</h1><button type="button" className="sf-main" onClick={() => setLocation("/")}>Voltar ao cardápio</button></div></div>;
  const cpfIncomplete = paymentMethod === "PIX" && pixAutomatic && digits(cpf).length !== 11;
  const changeForCentsValue = paymentMethod === "CASH" && changeFor ? Math.round(Number(changeFor.replace(",", ".")) * 100) : undefined;
  const changeForInsufficient = changeForCentsValue !== undefined && changeForCentsValue < total;
  const submit = (event: FormEvent) => { event.preventDefault(); if (askingIdentity || (routeRequired && !deliveryRouteId) || addressLooksOutOfRoute || cpfIncomplete || changeForInsufficient) return; const order = { ...cartInput, paymentMethod, customer: { phone: normalizedPhone, name }, address: fulfillmentType === "DELIVERY" ? address : undefined, customerNote: note || undefined, changeForCents: changeForCentsValue, ownerProofCodes: loadOrderCodes(normalizedPhone) }; createOrder.mutate({ ...order, operationId: findPendingCheckoutOperationId(order) ?? operationIdRef.current }); };
  const retrying = isRetryingOffline(createOrder) || isRetryingOffline(createCardPayment) || isRetryingOffline(createPixPayment);
  const actionLabel = retrying ? "Sem conexão, tentando de novo…" : createOrder.isPending ? "Enviando pedido…" : createCardPayment.isPending ? "Abrindo pagamento…" : createPixPayment.isPending ? "Gerando o Pix…" : "Confirmar pedido";
  const delivering = fulfillmentType === "DELIVERY";
  const helpHref = whatsAppHref(settings.data?.phone, "Olá! Estou fazendo um pedido no site do Comandiva e preciso de ajuda.");
  return <div className="sf" data-tema={theme}><form onSubmit={submit} className="sf-app sf-pay">
    <header className="sf-top"><button type="button" aria-label="Voltar ao cardápio" onClick={() => setLocation("/")}><ArrowLeft /></button><h1>Quase lá</h1>{helpHref && <a href={helpHref} target="_blank" rel="noopener noreferrer" aria-label="Falar no WhatsApp"><MessageCircle /></a>}</header>
    <main>
      <section className="sf-step"><h2>Como quer receber?</h2><div className="sf-choices"><Choice icon={Bike} label="Receber em casa" selected={delivering} onSelect={() => setFulfillmentType("DELIVERY")} /><Choice icon={Store} label="Retirar no balcão" selected={!delivering} onSelect={() => setFulfillmentType("PICKUP")} /></div>
        {delivering && !routeRequired && <p>Chega em {preview.data?.estimatedDeliveryMin ?? 30} a {preview.data?.estimatedDeliveryMax ?? 50} min.</p>}</section>
      <section className="sf-step"><h2>{delivering ? "Quem vai receber?" : "Quem vai retirar?"}</h2><div className="sf-fields">
        <Field id="phone" label="Telefone" wide required type="tel" inputMode="tel" autoComplete="tel-national" value={phoneMask(phone)} onChange={event => changePhone(event.target.value)} placeholder="(85) 99999-9999" />
        {saved && identity !== "no" && <div className="sf-field-wide">{askingIdentity ? <div className="sf-ask"><p>É você, <strong>{saved.name.split(" ")[0]}</strong>?</p><div><button type="button" onClick={() => confirmIdentity(true)}>Sim, sou eu</button><button type="button" onClick={() => confirmIdentity(false)}>Não</button></div></div> : <p className="sf-box" data-good="true"><Check />Que bom te ver de novo! Confira seus dados.</p>}</div>}
        <Field id="name" label="Nome" wide required autoComplete="name" value={name} onChange={event => setName(event.target.value)} />
      </div></section>
      {delivering && <section className="sf-step"><h2>Onde entregar?</h2>
        <AddressFields address={address} onChange={setAddress} knownCities={[restaurantCity, ...(identity === "yes" && saved?.address ? [saved.address] : [])]} onClear={identity === "yes" && saved?.address ? () => setAddress(emptyAddress) : undefined}>
          {routeRequired && (selectedRoute || showPicker) && <AreaPicker selected={selectedRoute} fix={lastAutoFix} open={showPicker} candidates={pickerCandidates} onOpen={() => setPickerOpen(true)} onClose={pickerOpen && deliveryRouteId ? () => setPickerOpen(false) : undefined} onChoose={chooseRouteManually}
            title={routeMatch.confidence === "ambiguous" ? "Esse bairro pode ser de mais de uma área. Qual é a sua?" : deliveryRouteId ? "Escolha sua área de entrega:" : "Não achamos esse bairro. Escolha sua área de entrega:"} />}
        </AddressFields>
        {addressLooksOutOfRoute && <p role="alert" className="sf-alert">O bairro ou a cidade não combina com a área "{selectedRoute?.name}". Corrija o endereço ou escolha a área certa.</p>}</section>}
      <PaymentStep method={paymentMethod} onMethod={setPaymentMethod} pickup={!delivering} available={{ pix: pixAvailable, cardOnline: cardOnlineAvailable }} checked={Boolean(capabilities.data)} pixAutomatic={pixAutomatic} cpf={cpfMask(cpf)} onCpf={setCpf} changeFor={changeFor} onChangeFor={setChangeFor} changeError={changeForInsufficient} totalCents={total} note={note} onNote={setNote} />
      <OrderSummary items={items} subtotalCents={subtotalCents} discountCents={discountCents} delivery={delivering ? { feeCents: deliveryFee, area: selectedRoute?.name, pending: routeRequired && !selectedRoute } : null} totalCents={total} />
    </main>
    <div className="sf-confirm">
      {previewBlockingError && <p role="alert" className="sf-alert">{previewNetworkError && localPrice && !localPrice.ok ? localPrice.message : preview.error?.message}</p>}
      {previewNetworkError && localPrice?.ok && <p className="sf-warn">Sem conexão. O preço foi calculado com os dados salvos no aparelho e pode estar desatualizado.</p>}
      {isRetryingOffline(createOrder) ? <div className="sf-warn"><OfflineRetryNotice stale={createOrderStale} className="" /></div> : <MutationErrorNotice error={createOrder.error} className="sf-alert" />}
      {isRetryingOffline(createCardPayment) || isRetryingOffline(createPixPayment) ? <p className="sf-warn">Sem conexão. Tentando abrir o pagamento de novo…</p> : (createCardPayment.error ?? createPixPayment.error) && <p role="alert" className="sf-alert">{(createCardPayment.error ?? createPixPayment.error)?.message} O pedido já foi registrado; escolha outra forma de pagamento ao entrar em contato.</p>}
      {askingIdentity ? <p className="sf-hint">Responda “É você?” para confirmar o pedido.</p> : routeRequired && !deliveryRouteId ? <p className="sf-hint">{address.neighborhood.trim().length < 3 ? "Falta o bairro da entrega." : "Informe um bairro que reconheçamos (ou escolha sua área na lista) para continuar."}</p> : cpfIncomplete ? <p className="sf-hint">Falta o CPF de quem vai pagar o Pix.</p> : null}
      <button type="submit" className="sf-main" disabled={createOrder.isPending || createCardPayment.isPending || createPixPayment.isPending || preview.isLoading || askingIdentity || Boolean(routeRequired && !deliveryRouteId) || previewBlockingError || addressLooksOutOfRoute || cpfIncomplete || changeForInsufficient}><span>{actionLabel}</span><span className="sf-num">{money(total)}</span></button>
    </div>
  </form></div>;
}
