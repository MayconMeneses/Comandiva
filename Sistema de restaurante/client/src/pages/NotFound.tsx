import { Button } from "@/components/ui/button";
import { applyColorTheme } from "@/lib/applyColorTheme";
import { trpc } from "@/lib/trpc";
import { isMarcaBackground, MARCA_GRADIENT } from "@shared/colorThemes";
import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";
import { useLocation } from "wouter";

export default function NotFound() {
  const [, setLocation] = useLocation();
  const settings = trpc.catalog.settings.useQuery();
  const marca = isMarcaBackground(settings.data?.customBackgroundColor);
  useEffect(() => { applyColorTheme(settings.data?.colorTheme, settings.data?.customBackgroundColor); }, [settings.data?.colorTheme, settings.data?.customBackgroundColor]);

  return (
    <div className="min-h-screen bg-background" style={marca ? { background: MARCA_GRADIENT } : undefined}>
      <header className="border-b bg-[#fffdf8] text-[#231d18]">
        <div className="page-shell flex h-16 items-center justify-center">
          <span className="font-display text-xl font-bold">Comandiva</span>
        </div>
      </header>
      <main className="page-shell max-w-3xl py-16 text-center">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-primary">Erro 404</p>
        <h1 className="mt-2 font-display text-4xl font-bold">Página não encontrada</h1>
        <p className="mt-3 text-sm text-muted-foreground">O endereço pode ter mudado ou não existe mais.</p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Button onClick={() => setLocation("/")}><ArrowLeft className="h-4 w-4" />Voltar ao cardápio</Button>
          <Button variant="outline" onClick={() => setLocation("/acompanhar")}>Acompanhar pedido</Button>
        </div>
      </main>
    </div>
  );
}
