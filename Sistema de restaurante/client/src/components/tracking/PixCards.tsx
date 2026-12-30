import Field from "@/components/checkout/Field";
import { money } from "@/lib/money";
import { trpc } from "@/lib/trpc";
import QRCodeLib from "qrcode";
import { useEffect, useState } from "react";
import CopyButton from "./CopyButton";

/** QR gerado no cliente a partir do "copia e cola" — o servidor nunca manda a imagem em si (ver server/db/orders.ts::savePixChargeForOrder). */
export function PixChargeCard({ pixCopyPaste, expiresAt, totalCents }: { pixCopyPaste: string; expiresAt: number; totalCents: number }) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { void QRCodeLib.toDataURL(pixCopyPaste, { width: 440, margin: 1 }).then(setQrDataUrl).catch(() => setQrDataUrl(null)); }, [pixCopyPaste]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const remainingMs = Math.max(0, expiresAt - now);
  if (remainingMs <= 0) return <section className="sf-pix"><h2>O Pix expirou</h2><p>Se o botão “Gerar novo Pix” não aparecer em instantes, fale com o restaurante.</p></section>;
  const minutes = Math.floor(remainingMs / 60000);
  const seconds = Math.floor((remainingMs % 60000) / 1000);
  return <section className="sf-pix"><h2>Pague com Pix</h2><p className="sf-pix-total sf-num">{money(totalCents)}</p>
    <CopyButton text={pixCopyPaste} label="Copiar código Pix" />
    <code className="sf-code sf-code-line">{pixCopyPaste}</code>
    {qrDataUrl && <img src={qrDataUrl} alt="QR Code Pix" className="sf-qr" />}
    <p>Vale por mais <span className="sf-num">{minutes}:{String(seconds).padStart(2, "0")}</span>. O pedido atualiza sozinho quando você pagar.</p>
  </section>;
}

/** Pix pela chave cadastrada pelo restaurante (sem cobrança automática): fica aqui até a equipe confirmar o pagamento. */
export function PixKeyCard({ pixKey, qrCodeUrl, totalCents }: { pixKey: string; qrCodeUrl: string | null; totalCents: number }) {
  return <section className="sf-pix"><h2>Pague com Pix</h2><p className="sf-pix-total sf-num">{money(totalCents)}</p>
    <CopyButton text={pixKey} label="Copiar chave Pix" />
    <code className="sf-code">{pixKey}</code>
    {qrCodeUrl && <img src={qrCodeUrl} alt="QR Code Pix do restaurante" className="sf-qr" />}
    <p>Este aviso some quando a equipe confirmar o pagamento.</p>
  </section>;
}

/** Pix vencido: pede o CPF de novo (não é guardado) e cria outra cobrança pro mesmo pedido. */
export function PixRegenerateCard({ publicCode, customerPhone, expired, onGenerated }: { publicCode: string; customerPhone: string; expired: boolean; onGenerated: () => void }) {
  const [cpf, setCpf] = useState("");
  const create = trpc.order.createPixPayment.useMutation({ onSuccess: onGenerated });
  const digits = cpf.replace(/\D/g, "");
  return <form className="sf-pix" onSubmit={event => { event.preventDefault(); if (digits.length === 11) create.mutate({ publicCode, customerPhone, payerCpf: digits }); }}>
    <h2>{expired ? "O Pix venceu" : "Pague com Pix"}</h2>
    <Field id="pix-cpf" label="CPF de quem vai pagar" value={cpf} onChange={event => setCpf(event.target.value)} inputMode="numeric" maxLength={14} placeholder="000.000.000-00" />
    <button type="submit" className="sf-main sf-main-center" disabled={digits.length !== 11 || create.isPending}>{create.isPending ? "Gerando…" : expired ? "Gerar novo Pix" : "Gerar Pix"}</button>
    {create.error && <p role="alert" className="sf-alert">{create.error.message}</p>}
  </form>;
}
