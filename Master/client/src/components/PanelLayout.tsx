import { InstallApp } from "@/components/InstallApp";
import { usePlatformAuth } from "@/hooks/usePlatformAuth";
import { useSystem } from "@/hooks/useSystem";
import { applyPanelTheme } from "@/lib/applyPanelTheme";
import { trpc } from "@/lib/trpc";
import { usePanelHead } from "@/lib/usePanelHead";
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";

const NAV_ITEMS = [
  // Mesma área que o servidor exige em masterPanel.dashboard (números de cobrança/MRR).
  { label: "Dashboard", path: "/painel", area: "billing" },
  { label: "Restaurantes", path: "/restaurantes", area: "restaurantes" },
  // Só o Comandiva tem cozinha na TV.
  { label: "Aparelhos da cozinha", path: "/aparelhos", area: "restaurantes", system: "comandiva" },
  { label: "Planos", path: "/planos", area: "planos" },
  { label: "Auditoria", path: "/auditoria", area: "auditoria" },
  { label: "Equipe", path: "/equipe", area: "equipe" },
  { label: "Manutenção", path: "/manutencao", area: "manutencao" },
  { label: "Saúde", path: "/saude", area: "manutencao" },
  { label: "Aparência", path: "/aparencia", area: "aparencia" },
  // Sem área de permissão: todo admin logado cuida da própria segurança (verificação de segurança, sessões).
  { label: "Segurança", path: "/seguranca", area: null },
] as const;

/** Primeira página do menu que a conta pode abrir (Segurança sempre pode). Usada quando a raiz não é permitida. */
export function firstAllowedPath(permissions: readonly string[]): string {
  return NAV_ITEMS.find(item => !item.area || permissions.includes(item.area))?.path ?? "/seguranca";
}

export function PanelLayout({ children }: { children: React.ReactNode }) {
  usePanelHead();
  // Só no celular: em telas largas o menu fica sempre à vista.
  const [menuOpen, setMenuOpen] = useState(false);
  const { admin, loading, logout } = usePlatformAuth();
  const [location, setLocation] = useLocation();
  const { system, info, visible } = useSystem();

  useEffect(() => {
    // Na raiz do domínio, quem não está logado é um visitante comum — manda
    // pro site comercial, não pro formulário de login do Painel Master (que
    // é uma ferramenta interna, não a porta de entrada pro público). Em
    // qualquer outra rota do Painel Master, mantém o comportamento normal.
    // Navegação COMPLETA (não setLocation): o roteador deste app só conhece o
    // site comercial antigo; com COMMERCIAL_SITE=futurista quem responde
    // /comercial é o servidor, então é ele que precisa ser consultado.
    if (!loading && !admin) {
      if (location === "/") window.location.replace("/comercial");
      else setLocation("/login");
    }
  }, [loading, admin, location, setLocation]);

  // PLATFORM_REQUIRE_2FA=true e conta sem a verificação de segurança: só a tela Segurança funciona (o servidor também barra o resto).
  useEffect(() => {
    if (!loading && admin?.mustSetupSecurity && location !== "/seguranca") setLocation("/seguranca");
  }, [loading, admin, location, setLocation]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menuOpen]);

  // Quem atende mais de um sistema escolhe antes qual quer abrir (com um só, ele já vem escolhido).
  useEffect(() => {
    if (!loading && admin && !admin.mustSetupSecurity && !system && location !== "/sistemas" && location !== "/seguranca") setLocation("/sistemas");
  }, [loading, admin, system, location, setLocation]);

  // Único ponto de montagem pra todas as páginas do Painel Master — aplica a
  // aparência salva assim que carrega (sem chamada nenhuma se não estiver
  // logado, `enabled: Boolean(admin)` evita um 401 desnecessário).
  const appearance = trpc.masterPanel.settings.getAppearance.useQuery(undefined, { enabled: Boolean(admin) && !admin?.mustSetupSecurity });
  useEffect(() => { if (admin) applyPanelTheme(appearance.data?.backgroundColor); }, [admin, appearance.data?.backgroundColor]);

  if (loading) return <div className="grid min-h-screen place-items-center text-ink-soft">Carregando…</div>;
  if (!admin) return null;

  return (
    <div className="min-h-dvh md:flex">
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-border bg-paper-raised px-4 py-2 md:hidden">
        <p className="min-w-0 truncate text-sm font-semibold text-ink">{system ? info.name : "Painel Master"}</p>
        <button type="button" aria-expanded={menuOpen} aria-controls="menu-painel" onClick={() => setMenuOpen(true)} className="min-h-11 rounded-lg border border-border px-4 text-sm font-medium text-ink">
          Menu
        </button>
      </header>
      {menuOpen ? <div aria-hidden="true" onClick={() => setMenuOpen(false)} className="fixed inset-0 z-40 bg-black/40 md:hidden" /> : null}
      <aside id="menu-painel" className={`${menuOpen ? "flex" : "hidden"} fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] shrink-0 flex-col overflow-y-auto border-r border-border bg-paper-raised p-4 md:static md:z-auto md:flex md:w-56`}>
        <button type="button" onClick={() => setMenuOpen(false)} className="mb-2 min-h-11 self-end rounded-lg px-3 text-sm font-medium text-ink-soft hover:bg-paper md:hidden">
          Fechar
        </button>
        <p className="px-2 text-xs font-bold uppercase tracking-wider text-accent">Painel Master</p>
        {system ? (
          <div className="mt-2 px-2">
            <p className="text-sm font-semibold text-ink">{info.name}</p>
            {visible.length > 1 ? <Link href="/sistemas" className="text-xs font-medium text-accent hover:underline">Trocar sistema</Link> : null}
          </div>
        ) : null}
        <nav className="mt-4 flex flex-col gap-1">
          {NAV_ITEMS.filter(item => (!item.area || admin.permissions.includes(item.area)) && (!("system" in item) || item.system === system)).map(item => (
            <Link
              key={item.path}
              href={item.path}
              onClick={() => setMenuOpen(false)}
              className={`rounded-lg px-3 py-3 text-sm font-medium md:py-2 ${(location === "/" ? "/painel" : location) === item.path ? "bg-accent text-white" : "text-ink-soft hover:bg-paper"}`}
            >
              {item.path === "/restaurantes" ? info.clientsLabel : item.label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto border-t border-border pt-3">
          <InstallApp />
          <p className="truncate px-2 text-xs text-ink-soft">{admin.email}</p>
          <button type="button" onClick={() => logout()} className="mt-1 w-full rounded-lg px-3 py-3 text-left md:py-2 text-sm font-medium text-ink-soft hover:bg-paper">
            Sair
          </button>
        </div>
      </aside>
      <main className="relative min-w-0 flex-1 overflow-hidden p-4 md:p-6">
        {/* Marca d'água — puramente decorativa, atrás do conteúdo real (z-0 vs z-10), sem interceptar clique. Centralizada de verdade (top/left 50% + translate -50%), não ancorada num canto — evita cortar a imagem contra o overflow-hidden do <main>. */}
        {system !== "tecnocel" ? <img src="/comandiva-logo-horizontal-dark.png" alt="" aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 z-0 w-[32rem] max-w-[70vw] -translate-x-1/2 -translate-y-1/2 opacity-[0.04] select-none" /> : null}
        <div className="relative z-10">{children}</div>
      </main>
    </div>
  );
}
