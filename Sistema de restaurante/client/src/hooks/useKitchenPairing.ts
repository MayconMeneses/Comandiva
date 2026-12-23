import { trpc } from "@/lib/trpc";
import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 4_000;

export type PairingView =
  | { step: "loading" }
  | { step: "code"; code: string; endsAt: number; silent: boolean }
  | { step: "expired" }
  | { step: "rejected" }
  | { step: "failed"; message: string };

/** Pede o código, acompanha a decisão do Master e avisa quando o aparelho foi autorizado. */
export function useKitchenPairing(onApproved: () => void) {
  const { mutateAsync: requestCode } = trpc.kitchenDevice.requestCode.useMutation({ retry: false, networkMode: "always" });
  const { mutateAsync: readStatus } = trpc.kitchenDevice.pairingStatus.useMutation({ retry: false, networkMode: "always" });
  const [view, setView] = useState<PairingView>({ step: "loading" });
  const approvedRef = useRef(onApproved);
  useEffect(() => { approvedRef.current = onApproved; });

  const newCode = useCallback(async () => {
    setView({ step: "loading" });
    try {
      const { code, expiresInMs } = await requestCode();
      setView({ step: "code", code, endsAt: Date.now() + expiresInMs, silent: false });
    } catch (error) {
      setView({ step: "failed", message: error instanceof Error && !/fetch|network/i.test(error.message) ? error.message : "Sem conexão com o servidor. Confira a internet." });
    }
  }, [requestCode]);

  // Ao abrir: a autorização pode ter saído enquanto a TV recarregava. Só pede outro código se não saiu.
  const startedRef = useRef(false);
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    readStatus().then(({ status }) => { if (status === "approved") approvedRef.current(); else void newCode(); }, () => void newCode());
  }, [readStatus, newCode]);

  const code = view.step === "code" ? view.code : null;
  useEffect(() => {
    if (!code) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const status = await readStatus().then(result => result.status, () => "unavailable" as const);
      if (stopped) return;
      if (status === "approved") return approvedRef.current();
      if (status === "rejected") return setView({ step: "rejected" });
      if (status === "expired" || status === "cancelled" || status === "none") return setView({ step: "expired" });
      setView(current => current.step === "code" ? (Date.now() >= current.endsAt ? { step: "expired" } : { ...current, silent: status === "unavailable" }) : current);
      timer = setTimeout(() => void poll(), POLL_MS);
    };
    timer = setTimeout(() => void poll(), POLL_MS);
    return () => { stopped = true; clearTimeout(timer); };
  }, [code, readStatus]);

  return { view, newCode };
}
