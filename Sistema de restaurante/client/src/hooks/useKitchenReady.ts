import type { KitchenOrder } from "@/components/kitchen/KitchenCard";
import { getDeviceId } from "@/lib/deviceId";
import { isRetryingOffline, offlineResilienceMutationOptions } from "@/lib/offlineRetry";
import { trpc } from "@/lib/trpc";
import { kitchenNumber } from "@shared/orderDomain";
import { useCallback, useEffect, useRef, useState } from "react";

export type KitchenFeedback = { tone: "ok" | "error" | "waiting"; text: string; canUndo?: boolean };
const FEEDBACK_MS = 8000;

export function orderPlace(order: Pick<KitchenOrder, "fulfillmentType" | "tableLabel" | "customerName">) {
  return order.fulfillmentType === "DINE_IN" && order.tableLabel ? order.tableLabel : order.customerName;
}

/** Marca pronto/desfaz, por número digitado ou por toque, e diz na tela o que aconteceu. */
export function useKitchenReady(queue: KitchenOrder[]) {
  const utils = trpc.useUtils();
  const settings = trpc.catalog.settings.useQuery();
  // As duas operações são seguras de repetir (server/routers/admin/kitchen.ts).
  const resilience = offlineResilienceMutationOptions(Boolean(settings.data?.offlineResilienceEnabled));
  const [feedback, setFeedback] = useState<KitchenFeedback | null>(null);
  // "Último" é o último DIGITADO, não o último confirmado: com a rede lenta, o
  // "−" apertado logo em seguida não pode cair no pedido anterior.
  const lastMarkedRef = useRef<number | null>(null);
  const pendingRef = useRef(new Set<number>());
  const undoWhenDoneRef = useRef(new Set<number>());
  const labelsRef = useRef(new Map<number, string>());

  useEffect(() => {
    if (!feedback || feedback.tone === "waiting") return;
    const timer = setTimeout(() => setFeedback(null), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const refresh = () => void utils.admin.operationalSnapshot.invalidate();
  const onError = (error: { message: string }) => { refresh(); setFeedback({ tone: "error", text: error.message }); };
  const undo = (orderId: number) => { lastMarkedRef.current = null; undoReady.mutate({ orderId, deviceId: getDeviceId() }); };
  const labelOf = (orderId: number) => labelsRef.current.get(orderId) ?? `Pedido ${kitchenNumber(orderId)}`;

  const markReady = trpc.admin.markOrderReady.useMutation({
    ...resilience,
    onSuccess: (_result, { orderId }) => {
      pendingRef.current.delete(orderId);
      if (undoWhenDoneRef.current.delete(orderId)) return undo(orderId);
      refresh();
      setFeedback({ tone: "ok", text: `${labelOf(orderId)} pronto`, canUndo: true });
    },
    onError: (error, { orderId }) => {
      pendingRef.current.delete(orderId);
      undoWhenDoneRef.current.delete(orderId);
      if (lastMarkedRef.current === orderId) lastMarkedRef.current = null;
      onError(error);
    },
  });
  const undoReady = trpc.admin.undoOrderReady.useMutation({
    ...resilience,
    onSuccess: (_result, { orderId }) => {
      refresh();
      setFeedback({ tone: "ok", text: `${labelOf(orderId)} voltou para a fila` });
    },
    onError,
  });

  const { mutate: mutateReady } = markReady;
  const markOrder = useCallback((order: KitchenOrder) => {
    labelsRef.current.set(order.id, `Pedido ${kitchenNumber(order.id)} (${orderPlace(order)})`);
    setFeedback({ tone: "waiting", text: `Marcando o pedido ${kitchenNumber(order.id)}…` });
    lastMarkedRef.current = order.id;
    pendingRef.current.add(order.id);
    mutateReady({ orderId: order.id, deviceId: getDeviceId() });
  }, [mutateReady]);
  const markNumber = (number: number) => {
    const matches = queue.filter(order => kitchenNumber(order.id) === number);
    if (matches.length === 1) markOrder(matches[0]);
    else setFeedback({ tone: "error", text: matches.length ? `Há dois pedidos ${number} na fila. Avise o atendente.` : `O pedido ${number} não está na fila.` });
  };
  const undoLast = () => {
    const last = lastMarkedRef.current;
    if (last === null) setFeedback({ tone: "error", text: "Não há pedido para desfazer." });
    else if (!pendingRef.current.has(last)) undo(last);
    else {
      undoWhenDoneRef.current.add(last);
      setFeedback({ tone: "waiting", text: `Desfazendo o pedido ${kitchenNumber(last)}…` });
    }
  };

  const offline = isRetryingOffline(markReady) || isRetryingOffline(undoReady);
  return { markOrder, markNumber, undoLast, feedback: offline ? { tone: "error" as const, text: "Sem conexão. Tentando de novo…" } : feedback };
}
