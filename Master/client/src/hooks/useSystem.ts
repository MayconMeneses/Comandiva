import { useCallback, useSyncExternalStore } from "react";
import { usePlatformAuth } from "@/hooks/usePlatformAuth";
import { hasSecondStep, SYSTEM_INFO, SYSTEM_KEYS, isSystemKey, type SystemKey } from "@shared/systems";

/**
 * Sistema aberto no painel (Comandiva, Tecnocel...). Só escolhe o que a tela mostra: quem decide o acesso é o
 * servidor, pelo sistema gravado em cada cliente (server/_core/systemAccess.ts).
 */
const STORAGE_KEY = "master.sistema";
const listeners = new Set<() => void>();

function readStored(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSystem() {
  const { admin } = usePlatformAuth();
  const stored = useSyncExternalStore(subscribe, readStored, () => null);

  const systems: readonly string[] = admin?.systems ?? [];
  const securityEnabled = hasSecondStep(admin);
  const visible = SYSTEM_KEYS.filter(key => systems.includes(key));
  // D-83: um sistema que exige o segundo passo só abre com a verificação de segurança cadastrada.
  const allowed = visible.filter(key => !SYSTEM_INFO[key].requiresSecondStep || securityEnabled);
  const chosen: SystemKey | null = isSystemKey(stored) && allowed.includes(stored) ? stored : allowed.length === 1 ? allowed[0] : null;

  const setSystem = useCallback((key: SystemKey) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, key);
    } catch {
      /* sem armazenamento: vale só nesta página */
    }
    listeners.forEach(listener => listener());
  }, []);

  return { system: chosen, systemKey: chosen ?? "comandiva", info: SYSTEM_INFO[chosen ?? "comandiva"], visible, allowed, securityEnabled, setSystem };
}
