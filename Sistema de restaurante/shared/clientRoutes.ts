/**
 * Rotas de tela do app e o título de cada uma na aba do navegador.
 *
 * O servidor usa esta lista para responder 404 de verdade quando o endereço não
 * existe (antes, qualquer endereço devolvia a página inicial com status 200).
 * Ao criar uma <Route> em client/src/App.tsx, inclua-a aqui: o teste
 * shared/clientRoutes.test.ts falha se as duas listas divergirem.
 */
export const DEFAULT_TITLE = "Comandiva — Peça online";
export const NOT_FOUND_TITLE = "Página não encontrada — Comandiva";

export const CLIENT_ROUTES: Record<string, string> = {
  "/": DEFAULT_TITLE,
  "/checkout": "Finalizar pedido — Comandiva",
  "/acompanhar": "Acompanhar pedido — Comandiva",
  "/sobre": "Sobre — Comandiva",
  "/faq": "Perguntas frequentes — Comandiva",
  "/politica-de-privacidade": "Política de Privacidade — Comandiva",
  "/termos-de-uso": "Termos de Uso — Comandiva",
  "/meus-dados": "Meus dados — Comandiva",
  "/painel-pedidos": "Painel de pedidos — Comandiva",
  "/cozinha": "Cozinha — Comandiva",
  "/cozinha/tv": "TV da cozinha — Comandiva",
  "/mesa/:token": "Mesa — Comandiva",
  "/suporte/entrar": "Suporte — Comandiva",
  "/admin": "Administração — Comandiva",
  "/admin/pedidos": "Pedidos — Comandiva",
  "/admin/rotas": "Rotas de entrega — Comandiva",
  "/admin/comprovante/:id": "Comprovante — Comandiva",
  "/admin/cardapio": "Cardápio — Comandiva",
  "/admin/mesas": "Mesas — Comandiva",
  "/admin/clientes": "Clientes — Comandiva",
  "/admin/relatorios": "Relatórios — Comandiva",
  "/admin/auditoria": "Auditoria — Comandiva",
  "/admin/conta": "Conta — Comandiva",
  "/admin/eventos": "Eventos — Comandiva",
  "/admin/configuracao": "Configuração — Comandiva",
  "/admin/plano": "Plano — Comandiva",
  "/admin/instalador": "Instalador — Comandiva",
};

// Mesmo critério do wouter: ignora maiúsculas/minúsculas e a barra final.
const matchers = Object.entries(CLIENT_ROUTES).map(([route, title]) => ({
  title,
  pattern: new RegExp(`^${route === "/" ? "" : route.replace(/:\w+/g, "[^/]+")}/?$`, "i"),
}));

function findRoute(pathname: string) {
  return matchers.find(({ pattern }) => pattern.test(pathname));
}

export function isKnownClientPath(pathname: string): boolean {
  return findRoute(pathname) !== undefined;
}

export function titleForPath(pathname: string): string {
  return findRoute(pathname)?.title ?? NOT_FOUND_TITLE;
}

/** "2026-10-07" -> "07/10/2026", sem passar por Date (fuso trocaria o dia). */
export function formatIsoDateBr(isoDate: string): string {
  return isoDate.split("-").reverse().join("/");
}
