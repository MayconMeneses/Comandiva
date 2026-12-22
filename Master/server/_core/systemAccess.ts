import { TRPCError } from "@trpc/server";
import { SYSTEM_INFO, SYSTEM_KEYS, hasSecondStep, isSystemKey, systemsOf, type SystemAction, type SystemKey } from "../../shared/systems";
import { getRestaurantById } from "../db/restaurants";

/**
 * Acesso por sistema no Painel Master (plano MASTER_LOJAS, D-79 e D-83 do Tecnocel). A regra vale pelo sistema
 * gravado no cliente, nunca pelo seletor da tela: quem só tem o Comandiva recebe FORBIDDEN num cliente do Tecnocel,
 * mesmo informando o id certo.
 */
export type SystemScopedAdmin = { role: "owner" | "member"; systems?: SystemKey[]; systemAccess?: string | null; securityEnabled: boolean; totpEnabled?: boolean };

export function allowedSystems(admin: SystemScopedAdmin): SystemKey[] {
  const systems = systemsOf(admin);
  return SYSTEM_KEYS.filter(key => systems.includes(key) && (!SYSTEM_INFO[key].requiresSecondStep || hasSecondStep(admin)));
}

export function assertSystemAccess(admin: SystemScopedAdmin, systemKey: string): SystemKey {
  if (!isSystemKey(systemKey) || !systemsOf(admin).includes(systemKey)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Sua conta não tem acesso a este sistema." });
  }
  if (SYSTEM_INFO[systemKey].requiresSecondStep && !hasSecondStep(admin)) {
    throw new TRPCError({ code: "FORBIDDEN", message: `Cadastre a verificação de segurança (menu Segurança) para abrir o ${SYSTEM_INFO[systemKey].name}.` });
  }
  return systemKey;
}

/** Carrega o cliente e confere o sistema dele. Cliente inexistente responde NOT_FOUND, como antes. */
export async function assertRestaurantAccess(admin: SystemScopedAdmin, restaurantId: number) {
  const restaurant = await getRestaurantById(restaurantId);
  if (!restaurant) throw new TRPCError({ code: "NOT_FOUND", message: "Restaurante não encontrado." });
  assertSystemAccess(admin, restaurant.systemKey);
  return restaurant;
}

/** Ação que o sistema do cliente ainda não tem (ver SYSTEM_ACTIONS): recusa no servidor, não só esconde na tela. */
export function assertSystemAction(systemKey: string, action: SystemAction): void {
  if (isSystemKey(systemKey) && SYSTEM_INFO[systemKey].actions[action]) return;
  const name = isSystemKey(systemKey) ? SYSTEM_INFO[systemKey].name : "este sistema";
  throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Isto ainda não está disponível para o ${name}.` });
}
