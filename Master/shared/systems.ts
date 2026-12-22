/**
 * Sistemas atendidos pelo Master único (plano MASTER_LOJAS do Tecnocel, D-79 a D-84). Cada cliente, plano e
 * recurso pertence a um sistema; a lista daqui é a fonte para validação no servidor e para os textos do painel.
 * A tabela `systems` guarda só a configuração de cada um (caminhos da instância).
 */
export const SYSTEM_KEYS = ["comandiva", "tecnocel"] as const;
export type SystemKey = (typeof SYSTEM_KEYS)[number];
export const DEFAULT_SYSTEM: SystemKey = "comandiva";

/**
 * Ações do painel que dependem do sistema. No Tecnocel cada uma chega na sua fase (modo suporte com permissão do
 * cliente na fase 4, mensalidade por loja na fase 5, conexão com a instância na fase 3); até lá o servidor recusa.
 */
export const SYSTEM_ACTIONS = ["supportMode", "delivery", "billing", "remoteSync"] as const;
export type SystemAction = (typeof SYSTEM_ACTIONS)[number];

export type SystemInfo = {
  name: string;
  description: string;
  clientLabel: string;
  clientsLabel: string;
  newClientLabel: string;
  /** D-83: o segundo passo (pergunta + código de 4 números ou código do aplicativo) é obrigatório para abrir este sistema, mesmo sem PLATFORM_REQUIRE_2FA. */
  requiresSecondStep: boolean;
  /** Criar cliente pelo painel. No Tecnocel (desde a fase 3) o cadastro chama a instância (masterPanel/tecnocelStores). */
  canCreateClients: boolean;
  actions: Record<SystemAction, boolean>;
};

export const SYSTEM_INFO: Record<SystemKey, SystemInfo> = {
  comandiva: {
    name: "Comandiva",
    description: "Restaurantes",
    clientLabel: "Restaurante",
    clientsLabel: "Restaurantes",
    newClientLabel: "Novo restaurante",
    requiresSecondStep: false,
    canCreateClients: true,
    actions: { supportMode: true, delivery: true, billing: true, remoteSync: true },
  },
  tecnocel: {
    name: "Tecnocel",
    description: "Lojas de celular",
    clientLabel: "Loja",
    clientsLabel: "Lojas",
    newClientLabel: "Nova loja",
    requiresSecondStep: true,
    canCreateClients: true,
    actions: { supportMode: true, delivery: false, billing: true, remoteSync: true },
  },
};

export function isSystemKey(value: unknown): value is SystemKey {
  return typeof value === "string" && (SYSTEM_KEYS as readonly string[]).includes(value);
}

/**
 * Sistemas que a conta enxerga. "owner" vê todos. "member" vê os marcados; sem marcação (contas criadas antes
 * desta mudança) vê só o Comandiva, que era o único sistema, para ninguém ganhar acesso novo sem querer.
 */
export function parseSystemAccess(raw: string | null | undefined, role: "owner" | "member"): SystemKey[] {
  if (role === "owner") return [...SYSTEM_KEYS];
  if (!raw) return [DEFAULT_SYSTEM];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return SYSTEM_KEYS.filter(key => parsed.includes(key));
  } catch {
    return [];
  }
}

/** Sistemas de uma conta já carregada; sem a lista pronta, aplica a mesma regra de parseSystemAccess pelo papel. */
export function systemsOf(admin: { role: "owner" | "member"; systems?: SystemKey[]; systemAccess?: string | null }): SystemKey[] {
  return admin.systems ?? parseSystemAccess(admin.systemAccess ?? null, admin.role);
}

export function serializeSystemAccess(list: readonly SystemKey[] | null | undefined): string {
  const unique = SYSTEM_KEYS.filter(key => list?.includes(key));
  return JSON.stringify(unique);
}

/** A conta tem algum segundo passo no login: pergunta + código de 4 números, código do aplicativo, ou os dois. */
export function hasSecondStep(admin: { securityEnabled?: boolean; totpEnabled?: boolean } | null | undefined): boolean {
  return Boolean(admin?.securityEnabled || admin?.totpEnabled);
}
