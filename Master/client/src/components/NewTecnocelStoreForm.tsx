import { SharedEmailCheckbox } from "@/components/TecnocelReleaseEmail";
import { TemporaryPasswordBox } from "@/components/TecnocelResend";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { trpc } from "@/lib/trpc";
import { parseReais } from "@shared/reais";
import { useState } from "react";

/**
 * Cadastro de loja do Tecnocel (fase 3): cria o cliente aqui e a loja na instância. Se a instância não responder, o
 * cliente fica registrado e o detalhe dele oferece "Reenviar cadastro". O valor da mensalidade é escolhido aqui, por
 * loja, e muda depois em "Mensalidade desta loja" no detalhe do cliente.
 */
export function NewTecnocelStoreForm({ onClose }: { onClose: () => void }) {
  const utils = trpc.useUtils();
  const [storeName, setStoreName] = useState("");
  const [priceText, setPriceText] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [allowSharedEmail, setAllowSharedEmail] = useState(false);
  const create = trpc.masterPanel.tecnocelStores.create.useMutation({
    onSuccess: () => { void utils.masterPanel.restaurants.list.invalidate(); },
  });
  const priceCents = priceText.trim() === "" ? null : parseReais(priceText);
  const priceInvalid = priceText.trim() !== "" && priceCents === null;
  const ready = storeName.trim().length >= 2 && adminName.trim().length >= 2 && adminEmail.includes("@") && priceCents !== null;

  if (create.data) {
    return (
      <div>
        <h2 className="text-base font-semibold text-ink">{create.data.provisioned ? "Loja criada no Tecnocel" : "Loja registrada, falta o Tecnocel"}</h2>
        {create.data.provisioned ? (
          <>
            <p className="mt-1 text-sm text-ink-soft">"{storeName}" já existe no Tecnocel. Entregue ao administrador o e-mail e a senha abaixo.</p>
            <TemporaryPasswordBox password={create.data.temporaryPassword} onClose={onClose} />
          </>
        ) : (
          <>
            <p className="mt-2 rounded-lg border border-amber-500 bg-amber-50 p-3 text-sm text-amber-900">{create.data.message}</p>
            <div className="mt-3 flex justify-end"><Button onClick={onClose}>Fechar</Button></div>
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      <h2 className="text-base font-semibold text-ink">Nova loja</h2>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Nome da loja *"><Input value={storeName} onChange={event => setStoreName(event.target.value)} placeholder="Nome da loja" /></Field>
        <Field label="Mensalidade da loja (R$) *">
          <Input inputMode="decimal" value={priceText} onChange={event => setPriceText(event.target.value)} placeholder="Ex.: 129,90" />
        </Field>
        <Field label="Nome do administrador *"><Input value={adminName} onChange={event => setAdminName(event.target.value)} placeholder="Quem vai administrar a loja" /></Field>
        <Field label="E-mail de login do administrador *"><Input type="email" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="admin@loja.com" /></Field>
        <Field label="Telefone de contato"><Input value={contactPhone} onChange={event => setContactPhone(event.target.value)} placeholder="(85) 90000-0000" /></Field>
      </div>
      <SharedEmailCheckbox checked={allowSharedEmail} onChange={setAllowSharedEmail} />
      <p className="mt-2 text-xs text-ink-soft">A loja começa com 7 dias grátis e depois paga este valor por mês. Com 0,00 ela fica sem cobrança e não é bloqueada. Dá para mudar o valor depois, no detalhe da loja.</p>
      {priceInvalid ? <p className="mt-2 text-xs text-red-700">Informe o valor, como 129,90 (ou 0,00 para não cobrar).</p> : null}
      {create.error ? <p className="mt-3 text-xs text-red-700">{create.error.message}</p> : null}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={create.isPending}>Cancelar</Button>
        <Button
          disabled={!ready || create.isPending}
          onClick={() => create.mutate({
            storeName: storeName.trim(), monthlyPriceCents: priceCents ?? 0, adminName: adminName.trim(),
            adminEmail: adminEmail.trim(), contactPhone: contactPhone.trim() || undefined,
            allowSharedEmail: allowSharedEmail || undefined,
          })}
        >
          {create.isPending ? "Criando…" : "Criar loja"}
        </Button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-ink-soft">{label}</span>
      <span className="mt-1 block">{children}</span>
    </label>
  );
}
