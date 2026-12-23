import { trpc } from "@/lib/trpc";
import { useCallback, useEffect, useRef, useState } from "react";

/** O acesso dura 15 min e o servidor o renova quando faltam menos de 5: conferindo a cada 4, ele nunca vence em uso. */
const KEEP_ALIVE_MS = 4 * 60_000;
const RETRY_MS = 5_000;

export type DevicePhase = "checking" | "pair" | "active";

/** Situação deste aparelho no servidor. Queda de rede nunca vira "desvinculado": só a resposta do servidor muda a fase. */
export function useKitchenDevice() {
  const connect = trpc.kitchenDevice.connect.useMutation({ retry: false, networkMode: "always" });
  const { mutateAsync } = connect;
  const [phase, setPhase] = useState<DevicePhase>("checking");
  const [revoked, setRevoked] = useState(false);
  const [deviceName, setDeviceName] = useState("");
  const [unreachable, setUnreachable] = useState(false);
  const runningRef = useRef(false);

  const check = useCallback(async () => {
    if (runningRef.current) return; // uma renovação por vez
    runningRef.current = true;
    try {
      const result = await mutateAsync();
      setUnreachable(false);
      setPhase(result.state);
      if (result.state === "active") { setDeviceName(result.deviceName); setRevoked(false); }
      else setRevoked(current => current || result.revoked);
    } catch {
      setUnreachable(true);
    } finally {
      runningRef.current = false;
    }
  }, [mutateAsync]);

  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    if (phase === "pair" && !unreachable) return;
    const timer = setInterval(() => void check(), unreachable || phase === "checking" ? RETRY_MS : KEEP_ALIVE_MS);
    return () => clearInterval(timer);
  }, [phase, unreachable, check]);

  return { phase, revoked, deviceName, unreachable, check };
}
