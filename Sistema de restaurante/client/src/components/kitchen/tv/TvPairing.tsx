import { Button } from "@/components/ui/button";
import { useKitchenPairing } from "@/hooks/useKitchenPairing";
import { Loader2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

function Countdown({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000));
  return <p className="mt-6 text-2xl tabular-nums">Este código vale por mais <strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</strong></p>;
}

export function TvMessage({ title, children }: { title: string; children?: ReactNode }) {
  return <main className="grid min-h-screen place-items-center bg-[#17120e] p-8 text-center text-[#fffaf3]"><div className="max-w-4xl"><h1 className="font-display text-4xl font-bold">{title}</h1>{children}</div></main>;
}

/** Tela de vinculação. Só mostra o código: nenhum dado do restaurante aparece antes da autorização. */
export function TvPairing({ revoked, onApproved }: { revoked: boolean; onApproved: () => void }) {
  const { view, newCode } = useKitchenPairing(onApproved);
  // Foco no único botão: o OK do controle remoto e o Enter do teclado já o acionam.
  // O tamanho da letra vai no <span>: a regra global `button { font: inherit }` vence as classes de texto.
  const again = (label = "Gerar outro código") => <Button autoFocus onClick={() => void newCode()} className="mt-8 h-16 rounded-xl px-8"><span className="text-2xl font-semibold">{label}</span></Button>;

  if (view.step === "loading") return <TvMessage title="Preparando o código…"><Loader2 className="mx-auto mt-8 h-12 w-12 animate-spin" /></TvMessage>;
  if (view.step === "expired") return <TvMessage title="O código venceu"><p className="mt-4 text-2xl">Aperte Enter ou OK para gerar outro.</p>{again()}</TvMessage>;
  if (view.step === "rejected") return <TvMessage title="A autorização foi recusada"><p className="mt-4 text-2xl">Fale com o responsável pelo sistema antes de tentar de novo.</p>{again()}</TvMessage>;
  if (view.step === "failed") return <TvMessage title="Não foi possível gerar o código"><p role="alert" className="mt-4 text-2xl">{view.message}</p>{again("Tentar de novo")}</TvMessage>;
  return <TvMessage title={revoked ? "O acesso desta TV foi retirado" : "Esta TV ainda não está vinculada"}>
    <p className="mt-4 text-2xl">Para autorizar, digite este código no <strong>Comandiva Master</strong>, em Aparelhos da cozinha:</p>
    <p aria-label={`Código ${[...view.code].join(" ")}`} className="mt-8 whitespace-nowrap rounded-3xl bg-[#fffaf3] px-10 py-6 font-mono text-8xl font-bold text-[#17120e]">{view.code.slice(0, 4)}-{view.code.slice(4)}</p>
    <Countdown endsAt={view.endsAt} />
    <p role="status" className="mt-2 text-lg text-[#d6c5af]">{view.silent ? "Sem resposta do Comandiva Master. Tentando de novo…" : "A tela muda sozinha assim que o aparelho for autorizado."}</p>
  </TvMessage>;
}
