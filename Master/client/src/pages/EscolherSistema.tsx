import { PanelLayout, firstAllowedPath } from "@/components/PanelLayout";
import { usePlatformAuth } from "@/hooks/usePlatformAuth";
import { useSystem } from "@/hooks/useSystem";
import { SYSTEM_INFO, type SystemKey } from "@shared/systems";
import { Link, useLocation } from "wouter";

/** Primeira tela depois do login para quem atende mais de um sistema: escolhe onde ver os clientes e fazer manutenção. */
export default function EscolherSistema() {
  const { system, visible, allowed, setSystem } = useSystem();
  const [, setLocation] = useLocation();
  const { admin } = usePlatformAuth();

  function open(key: SystemKey) {
    setSystem(key);
    const permissions: readonly string[] = admin?.permissions ?? [];
    setLocation(permissions.includes("restaurantes") ? "/restaurantes" : firstAllowedPath(permissions));
  }

  return (
    <PanelLayout>
      <h1 className="text-xl font-bold text-ink">Escolha o sistema</h1>
      <p className="mt-1 text-sm text-ink-soft">Os clientes, planos e a manutenção aparecem separados por sistema. Dá para trocar a qualquer momento pelo menu.</p>
      <div className="mt-6 grid max-w-3xl gap-4 sm:grid-cols-2">
        {visible.map(key => {
          const info = SYSTEM_INFO[key];
          const blocked = !allowed.includes(key);
          return (
            <div key={key} className={`rounded-xl border bg-paper-raised p-5 ${system === key ? "border-accent" : "border-border"}`}>
              <p className="text-xs font-bold uppercase tracking-wider text-accent">{info.description}</p>
              <h2 className="mt-1 text-lg font-semibold text-ink">{info.name}</h2>
              {blocked ? (
                <p className="mt-3 text-sm text-ink-soft">
                  Para abrir o {info.name}, cadastre antes a verificação de segurança em{" "}
                  <Link href="/seguranca" className="font-medium text-accent hover:underline">Segurança</Link>.
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => open(key)}
                  className="mt-4 min-h-11 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Abrir {info.clientsLabel.toLowerCase()}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </PanelLayout>
  );
}
