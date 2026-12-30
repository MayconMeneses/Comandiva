import { useCart } from "@/contexts/CartContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import WhatsAppButton from "@/components/WhatsAppButton";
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
import { isMarcaBackground, MARCA_GRADIENT } from "@shared/colorThemes";
import { addressMatchesRoute, findBestRouteMatch } from "@shared/orderDomain";
import { cityFromRestaurantAddress } from "@shared/restaurantCity";
import { ArrowLeft, ChevronRight, Clock3, MapPin, PackageCheck, Phone, ShoppingBag } from "lucide-react";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const digits = (value: string) => value.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
const phoneMask = (value: string) => { const p = digits(value); return p.length <= 10 ? p.replace(/(\d{2})(\d{0,4})(\d{0,4})/, (_, a, b, c) => `(${a}${b ? `) ${b}` : ""}${c ? `-${c}` : ""}`) : p.replace(/(\d{2})(\d{0,5})(\d{0,4})/, (_, a, b, c) => `(${a}) ${b}${c ? `-${c}` : ""}`); };

const cpfMask = (value: string) => { const digitsOnly = value.replace(/\D/g, "").slice(0, 11); return digitsOnly.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2"); };

export default function Checkout() {
  const [, setLocation] = useLocation(); const { items, subtotalCents, clearCart } = useCart();
  const [fulfillmentType, setFulfillmentType] = useState<"DELIVERY" | "PICKUP">("DELIVERY"); const [paymentMethod, setPaymentMethod] = useState<"PIX" | "CASH" | "CARD_ON_DELIVERY" | "CARD_ONLINE">("PIX"); const settings = trpc.catalog.settings.useQuery(); const marca = isMarcaBackground(settings.data?.customBackgroundColor); useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);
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
  if (!items.length) return <div className="grid min-h-screen place-items-center bg-background p-6 text-center" style={marca ? { background: MARCA_GRADIENT } : undefined}><div><ShoppingBag className="mx-auto mb-5 h-10 w-10 text-primary" /><h1 className="font-display text-3xl font-bold">Sua sacola está vazia.</h1><p className="mt-2 text-muted-foreground">Escolha algo especial no nosso cardápio.</p><Button onClick={() => setLocation("/")} className="mt-6 rounded-xl bg-primary hover:bg-primary-hover">Voltar ao cardápio</Button></div></div>;
  const cpfIncomplete = paymentMethod === "PIX" && pixAutomatic && digits(cpf).length !== 11;
  const changeForCentsValue = paymentMethod === "CASH" && changeFor ? Math.round(Number(changeFor.replace(",", ".")) * 100) : undefined;
  const changeForInsufficient = changeForCentsValue !== undefined && changeForCentsValue < total;
  const submit = (event: FormEvent) => { event.preventDefault(); if (askingIdentity || (routeRequired && !deliveryRouteId) || addressLooksOutOfRoute || cpfIncomplete || changeForInsufficient) return; const order = { ...cartInput, paymentMethod, customer: { phone: normalizedPhone, name }, address: fulfillmentType === "DELIVERY" ? address : undefined, customerNote: note || undefined, changeForCents: changeForCentsValue, ownerProofCodes: loadOrderCodes(normalizedPhone) }; createOrder.mutate({ ...order, operationId: findPendingCheckoutOperationId(order) ?? operationIdRef.current }); };
  return <div className="min-h-screen bg-background" style={marca ? { background: MARCA_GRADIENT } : undefined}><header className="border-b bg-[#fffdf8] text-[#231d18]"><div className="page-shell flex h-16 items-center justify-between"><button onClick={() => setLocation("/")} className="flex items-center gap-2 text-sm font-semibold"><ArrowLeft className="h-4 w-4" />Cardápio</button><span className="font-display text-xl font-bold">Comandiva</span><span className="w-20" /></div></header><main className="page-shell py-8 sm:py-12"><div className="mb-9"><p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Finalização segura</p><h1 className="mt-2 font-display text-4xl font-bold">Quase lá.</h1></div><div className="grid gap-8 lg:grid-cols-[1fr_380px]"><form onSubmit={submit} className="space-y-7"><section className="rounded-2xl bg-[#fffdf8] p-5 text-[#231d18] shadow-[0_12px_35px_rgba(53,34,17,.06)] sm:p-7"><div className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center rounded-full bg-[#f3e2d8] text-sm font-bold text-primary">1</span><div><h2 className="font-display text-2xl font-bold">Como prefere receber?</h2><p className="text-sm text-[#736452]">Escolha entrega ou retirada.</p></div></div><div className="mt-6 grid gap-3 sm:grid-cols-2">{([ ["DELIVERY", "Receber em casa", MapPin], ["PICKUP", "Retirar no balcão", PackageCheck] ] as const).map(([type, label, Icon]) => <button type="button" key={type} aria-pressed={fulfillmentType === type} onClick={() => setFulfillmentType(type)} className={`flex items-center gap-3 rounded-xl border p-4 text-left transition ${fulfillmentType === type ? "border-primary bg-[#fdf1eb]" : "border-[#e0d5c5] hover:border-[#bd8a7c]"}`}><Icon className={`h-5 w-5 ${fulfillmentType === type ? "text-primary" : "text-[#8c7e6c]"}`} /><span className="text-sm font-semibold">{label}</span></button>)}</div>{fulfillmentType === "DELIVERY" && routeRequired ? <p className="mt-5 text-sm text-[#736452]">Sua área de entrega e a taxa são identificadas automaticamente pelo bairro que você informar no passo 2 — nenhuma escolha manual necessária.</p> : null}{fulfillmentType === "DELIVERY" && !routeRequired ? <p className="mt-4 flex items-center gap-2 text-sm text-[#766c61]"><Clock3 className="h-4 w-4 text-primary" />Entrega estimada entre {preview.data?.estimatedDeliveryMin ?? 30} e {preview.data?.estimatedDeliveryMax ?? 50} min.</p> : null}{fulfillmentType === "DELIVERY" && selectedRoute ? <p className="mt-4 flex items-center gap-2 text-sm text-[#766c61]"><Clock3 className="h-4 w-4 text-primary" />Entrega estimada entre {selectedRoute.estimatedDeliveryMin} e {selectedRoute.estimatedDeliveryMax} min.</p> : null}</section>
    <section className="rounded-2xl bg-[#fffdf8] p-5 text-[#231d18] shadow-[0_12px_35px_rgba(53,34,17,.06)] sm:p-7"><div className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center rounded-full bg-[#f3e2d8] text-sm font-bold text-primary">2</span><div><h2 className="font-display text-2xl font-bold">Seus dados</h2><p className="text-sm text-[#736452]">Usamos seu telefone para identificar seu pedido.</p></div></div><div className="mt-6 grid gap-5 sm:grid-cols-2"><div className="sm:col-span-2"><Label htmlFor="phone">Telefone</Label><div className="relative mt-2"><Phone className="absolute left-3 top-3 h-4 w-4 text-[#736452]" /><Input id="phone" required value={phoneMask(phone)} onChange={event => changePhone(event.target.value)} placeholder="(85) 99999-9999" className="h-10 rounded-xl bg-[#fffdfa] text-[#231d18] pl-9" /></div></div>{saved && identity !== "no" && <div className="sm:col-span-2 rounded-xl border border-[#cfe0c8] bg-[#f4faf1] p-4">{askingIdentity ? <><p className="text-sm font-semibold text-[#3b6b2a]">É você, <strong>{saved.name.split(" ")[0]}</strong>?</p><div className="mt-3 flex flex-wrap gap-2"><Button type="button" onClick={() => confirmIdentity(true)} className="h-9 rounded-lg bg-primary hover:bg-primary-hover">Sim, sou eu</Button><Button type="button" variant="outline" onClick={() => confirmIdentity(false)} className="h-9 rounded-lg">Não</Button></div></> : <p className="text-sm font-semibold text-[#3b6b2a]">Que bom te ver de novo! Confira seus dados abaixo.</p>}</div>}<div className="sm:col-span-2"><Label htmlFor="name">Nome</Label><Input id="name" required value={name} onChange={event => setName(event.target.value)} placeholder="Como podemos te chamar?" className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" /></div></div>{fulfillmentType === "DELIVERY" && <div className="mt-7 border-t pt-6"><h3 className="font-semibold">Endereço de entrega</h3><><p className="mt-1 text-sm text-[#736452]">Seu pedido será entregue neste endereço.</p>{identity === "yes" && saved?.address && <button type="button" onClick={() => setAddress(emptyAddress)} className="mt-1 text-sm font-semibold text-primary underline underline-offset-2">Entregar em outro endereço</button>}<div className="mt-5 grid gap-4 sm:grid-cols-6"><div className="sm:col-span-6"><Label htmlFor="street">Rua</Label><Input id="street" required value={address.street} onChange={event => setAddress({ ...address, street: event.target.value })} className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" /></div><div className="sm:col-span-2"><Label htmlFor="number">Número</Label><Input id="number" required value={address.number} onChange={event => setAddress({ ...address, number: event.target.value })} className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" /></div><div className="sm:col-span-4"><Label htmlFor="complement">Complemento</Label><Input id="complement" value={address.complement} onChange={event => setAddress({ ...address, complement: event.target.value })} placeholder="Apto, bloco, casa…" className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" /></div><div className="sm:col-span-6"><Label htmlFor="neighborhood">Bairro</Label><Input id="neighborhood" required value={address.neighborhood} onChange={event => setAddress({ ...address, neighborhood: event.target.value })} placeholder="Digite seu bairro — identificamos a rota sozinhos" className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" />{routeRequired && deliveryRouteId && selectedRoute && <div className="mt-2 rounded-xl border border-[#cfe0c8] bg-[#f4faf1] px-4 py-3 text-sm text-[#3b6b2a]">{lastAutoFix && <p className="mb-1 text-[#8d3e27]">Ajustamos o bairro de "{lastAutoFix.from}" para <strong>"{lastAutoFix.to}"</strong>.</p>}<p>Área de entrega identificada: <strong>{selectedRoute.name}</strong> · frete {money(selectedRoute.deliveryFeeCents)} · {selectedRoute.estimatedDeliveryMin}–{selectedRoute.estimatedDeliveryMax} min.</p><button type="button" onClick={() => setPickerOpen(true)} className="mt-1 font-semibold text-[#4a7a37] underline underline-offset-2">Não é essa? Ver outras áreas</button></div>}{showPicker && <div className="mt-2 rounded-xl border border-[#e4d8c8] bg-[#fffaf5] p-4"><p className="text-sm font-semibold text-[#4a3d30]">{routeMatch.confidence === "ambiguous" ? "Esse bairro pode ser de mais de uma área — escolha a certa:" : deliveryRouteId ? "Escolha sua área de entrega:" : "Não identificamos automaticamente esse bairro — escolha sua área de entrega:"}</p><div className="mt-3 flex flex-wrap gap-2">{pickerCandidates.map(route => <button type="button" key={route.id} aria-pressed={deliveryRouteId === route.id} onClick={() => chooseRouteManually(route.id)} className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${deliveryRouteId === route.id ? "border-primary bg-[#fdf1eb] text-[#9f3d26]" : "border-[#d9c9b4] bg-white text-[#4a3d30] hover:border-[#bd8a7c]"}`}>{route.name} · {money(route.deliveryFeeCents)}</button>)}</div>{pickerOpen && deliveryRouteId && <button type="button" onClick={() => setPickerOpen(false)} className="mt-3 text-xs font-semibold text-[#8c7e6c] underline underline-offset-2">Fechar</button>}</div>}</div><div className="sm:col-span-4"><Label htmlFor="city">Cidade</Label><Input id="city" required minLength={2} maxLength={120} value={address.city} onChange={event => setAddress({ ...address, city: event.target.value })} className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" /></div><div className="sm:col-span-2"><Label htmlFor="state">UF</Label><Input id="state" required minLength={2} maxLength={2} autoCapitalize="characters" value={address.state} onChange={event => setAddress({ ...address, state: event.target.value.replace(/[^a-z]/gi, "").toUpperCase() })} className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" /></div><div className="sm:col-span-6"><Label htmlFor="reference">Ponto de referência</Label><Input id="reference" value={address.reference} onChange={event => setAddress({ ...address, reference: event.target.value })} placeholder="Ex.: próximo à praça" className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" /></div></div></>{addressLooksOutOfRoute && <p role="alert" className="mt-4 rounded-xl border border-[#edb8aa] bg-[#fff2ee] px-4 py-3 text-sm text-[#a43720]">O bairro/cidade informado não parece coincidir com a rota de entrega selecionada ("{selectedRoute?.name}"). Corrija o endereço ou escolha a rota correta para continuar.</p>}</div>}</section>
    <section className="rounded-2xl bg-[#fffdf8] p-5 text-[#231d18] shadow-[0_12px_35px_rgba(53,34,17,.06)] sm:p-7"><div className="flex items-center gap-3"><span className="grid h-8 w-8 place-items-center rounded-full bg-[#f3e2d8] text-sm font-bold text-primary">3</span><div><h2 className="font-display text-2xl font-bold">Pagamento</h2><p className="text-sm text-[#736452]">Escolha como deseja pagar.</p></div></div><div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">{([["PIX", "Pix", pixAvailable], ["CARD_ON_DELIVERY", fulfillmentType === "PICKUP" ? "Cartão no balcão" : "Cartão na entrega", true], ["CASH", "Dinheiro", true], ["CARD_ONLINE", "Cartão online", cardOnlineAvailable]] as const).map(([method, label, available]) => <button type="button" key={method} aria-pressed={paymentMethod === method} disabled={!available} onClick={() => setPaymentMethod(method)} className={`rounded-xl border px-3 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${paymentMethod === method ? "border-primary bg-[#fdf1eb] text-[#9f3d26]" : "border-[#e0d5c5]"}`}>{label}{!available && capabilities.data ? <span className="mt-0.5 block text-[11px] font-normal text-[#736452]">Indisponível no momento</span> : null}</button>)}</div>{paymentMethod === "CARD_ONLINE" && <p className="mt-5 rounded-xl border border-[#e0d5c5] bg-[#fffaf3] p-4 text-sm text-[#4a3d30]">Você será redirecionado para uma página segura para digitar os dados do cartão. Não pedimos nem guardamos o número do seu cartão neste site.</p>}{paymentMethod === "CASH" && <div className="mt-5"><Label htmlFor="change">Troco para quanto?</Label><Input id="change" inputMode="decimal" value={changeFor} onChange={event => setChangeFor(event.target.value)} placeholder="Ex.: 50,00" className="mt-2 h-10 rounded-xl bg-[#fffdfa] text-[#231d18]" />{changeForInsufficient && <p role="alert" className="mt-2 text-sm text-[#a43720]">O valor precisa ser igual ou maior que o total do pedido ({money(total)}).</p>}</div>}{paymentMethod === "PIX" && !pixAutomatic && <div className="mt-5 rounded-xl border border-[#e0d5c5] bg-[#fffaf3] p-4"><p className="text-sm font-semibold text-[#4a3d30]">Depois de confirmar o pedido, você verá a chave Pix do restaurante na tela de acompanhamento. Pague por lá e a equipe confirma o pagamento.</p></div>}{paymentMethod === "PIX" && pixAutomatic && <div className="mt-5 rounded-xl border border-[#e0d5c5] bg-[#fffaf3] p-4"><p className="text-sm font-semibold text-[#4a3d30]">O QR Code e o Pix copia e cola aparecem na próxima tela, gerados na hora — o pagamento é confirmado automaticamente assim que você pagar.</p><div className="mt-3"><Label htmlFor="cpf">CPF de quem vai pagar</Label><Input id="cpf" required inputMode="numeric" value={cpfMask(cpf)} onChange={event => setCpf(event.target.value)} placeholder="000.000.000-00" className="mt-2 h-10 rounded-xl bg-white text-[#231d18]" /><p className="mt-1.5 text-xs text-[#736452]">Exigido pelo Mercado Pago para gerar a cobrança Pix.</p></div></div>}<div className="mt-5"><Label htmlFor="note">Observações para o pedido</Label><Textarea id="note" value={note} onChange={event => setNote(event.target.value)} placeholder="Algum detalhe importante para a cozinha?" className="mt-2 min-h-20 rounded-xl bg-[#fffdfa] text-[#231d18]" /></div></section>
    {previewBlockingError && <p role="alert" className="rounded-xl border border-[#edb8aa] bg-[#fff2ee] px-4 py-3 text-sm text-[#a43720]">{previewNetworkError && localPrice && !localPrice.ok ? localPrice.message : preview.error?.message}</p>}{previewNetworkError && localPrice?.ok && <p className="rounded-xl border border-[#ecd49d] bg-[#fffaf0] px-4 py-3 text-sm text-[#7d5d18]">Sem conexão — preço calculado com os dados salvos no aparelho, pode estar desatualizado.</p>}{routeRequired && !deliveryRouteId && <p className="rounded-xl border border-[#ecd49d] bg-[#fffaf0] px-4 py-3 text-sm text-[#7d5d18]">Informe um bairro que reconheçamos (ou escolha sua área na lista) para continuar.</p>}{isRetryingOffline(createOrder) ? <div className="rounded-xl border border-[#ecd49d] bg-[#fffaf0] px-4 py-3"><OfflineRetryNotice stale={createOrderStale} className="text-[#7d5d18]" /></div> : <MutationErrorNotice error={createOrder.error} className="rounded-xl border border-[#edb8aa] bg-[#fff2ee] px-4 py-3 text-sm text-[#a43720]" />}{isRetryingOffline(createCardPayment) || isRetryingOffline(createPixPayment) ? <p className="rounded-xl border border-[#ecd49d] bg-[#fffaf0] px-4 py-3 text-sm text-[#7d5d18]">Sem conexão. Tentando abrir o pagamento de novo…</p> : (createCardPayment.error ?? createPixPayment.error) && <p role="alert" className="rounded-xl border border-[#edb8aa] bg-[#fff2ee] px-4 py-3 text-sm text-[#a43720]">{(createCardPayment.error ?? createPixPayment.error)?.message} O pedido já foi registrado; escolha outra forma de pagamento ao entrar em contato.</p>}{askingIdentity && <p className="text-sm font-semibold text-muted-foreground">Responda “É você?” em “Seus dados” para confirmar o pedido.</p>}<Button type="submit" disabled={createOrder.isPending || createCardPayment.isPending || createPixPayment.isPending || preview.isLoading || askingIdentity || Boolean(routeRequired && !deliveryRouteId) || previewBlockingError || addressLooksOutOfRoute || cpfIncomplete || changeForInsufficient} className="h-13 w-full rounded-xl bg-primary text-base hover:bg-primary-hover">{isRetryingOffline(createOrder) || isRetryingOffline(createCardPayment) || isRetryingOffline(createPixPayment) ? "Sem conexão, tentando de novo…" : createOrder.isPending ? "Enviando pedido…" : createCardPayment.isPending ? "Abrindo pagamento…" : createPixPayment.isPending ? "Gerando o Pix…" : `Confirmar pedido · ${money(total)}`}<ChevronRight className="ml-2 h-4 w-4" /></Button></form>
    <aside className="h-fit rounded-2xl bg-[#17120e] p-6 text-[#fffaf3] shadow-xl lg:sticky lg:top-24"><p className="text-xs font-bold uppercase tracking-[.16em] text-[#e9c98f]">Resumo do pedido</p><div className="mt-5 space-y-4">{items.map(item => <div key={item.id} className="flex gap-3 text-sm"><span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-[#42362b] text-xs font-bold">{item.quantity}</span><div className="min-w-0 flex-1"><p className="font-medium">{item.name}</p>{item.addons.map(addon => <p key={addon.id} className="mt-0.5 text-xs text-[#b9aa96]">+ {addon.name}</p>)}</div><span>{money((item.basePriceCents + item.addons.reduce((sum, addon) => sum + addon.priceCents, 0)) * item.quantity)}</span></div>)}</div><div className="mt-6 space-y-3 border-t border-[#4a3d30] pt-5 text-sm"><div className="flex justify-between text-[#d2c4b0]"><span>Subtotal</span><span>{money(subtotalCents)}</span></div>{discountCents > 0 ? <div className="flex justify-between text-[#9fd08a]"><span>Desconto da promoção</span><span>− {money(discountCents)}</span></div> : null}{fulfillmentType === "DELIVERY" && selectedRoute ? <div className="flex justify-between gap-3 text-[#d2c4b0]"><span>Rota</span><span className="text-right">{selectedRoute.name}</span></div> : null}<div className="flex justify-between text-[#d2c4b0]"><span>Taxa de entrega</span><span>{deliveryFee ? money(deliveryFee) : "Grátis"}</span></div><div className="flex justify-between pt-2 text-lg font-bold"><span>Total</span><span className="text-[#e9c98f]">{money(total)}</span></div></div></aside></div></main><WhatsAppButton phone={settings.data?.phone} /></div>;
}
