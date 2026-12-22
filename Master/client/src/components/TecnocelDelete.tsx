import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { trpc } from "@/lib/trpc";
import { useState } from "react";
import { useLocation } from "wouter";

type Step = "closed" | "ask" | "confirm";

/** Exclusão definitiva da loja do Tecnocel: duas confirmações e a senha da própria conta do Master (só owner). */
export function TecnocelDelete({ restaurantId, storeName }: { restaurantId: number; storeName: string }) {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const [step, setStep] = useState<Step>("closed");
  const [password, setPassword] = useState("");
  const [filesLeft, setFilesLeft] = useState(false);
  const leave = () => {
    void utils.masterPanel.restaurants.list.invalidate();
    navigate("/restaurantes");
  };
  const remove = trpc.masterPanel.tecnocelStores.delete.useMutation({
    onSuccess: data => {
      close();
      if (data.filesRemoved) leave();
      else setFilesLeft(true);
    },
    onError: () => setPassword(""),
  });
  function close() {
    setStep("closed");
    setPassword("");
  }
  const cancel = () => {
    if (remove.isPending) return;
    close();
    remove.reset();
  };

  return (
    <div className="mt-3 rounded-lg border border-red-300 bg-paper p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-red-700">Excluir loja</p>
      <p className="mt-1 text-xs text-ink-soft">
        Apaga a loja no Tecnocel e aqui no Master, com usuários, clientes, ordens, vendas, estoque, fotos e cobranças.
        Não tem volta. Para só parar a cobrança ou o acesso, use o status da loja.
      </p>
      {filesLeft ? (
        <div role="alert" className="mt-2 rounded-lg border border-amber-500 bg-amber-50 p-3 text-xs text-amber-900">
          A loja foi excluída, mas algum arquivo dela não pôde ser apagado do servidor. Avise o suporte técnico.
          <Button variant="outline" className="ml-2" onClick={leave}>Voltar para a lista</Button>
        </div>
      ) : (
        <Button variant="danger" className="mt-2" onClick={() => setStep("ask")}>Excluir loja</Button>
      )}
      <ConfirmDialog
        open={step === "ask"}
        title={`Excluir "${storeName}"?`}
        description="Todos os dados desta loja serão apagados, no Tecnocel e no Master."
        confirmLabel="Sim, continuar"
        danger
        onCancel={cancel}
        onConfirm={() => setStep("confirm")}
      />
      <ConfirmDialog
        open={step === "confirm"}
        title="Tem certeza?"
        description={`Depois de confirmar, "${storeName}" não pode ser recuperada. Digite a sua senha do Master para excluir.`}
        confirmLabel="Excluir para sempre"
        danger
        pending={remove.isPending}
        confirmDisabled={password === ""}
        onCancel={cancel}
        onConfirm={() => remove.mutate({ restaurantId, password })}
      >
        {remove.error ? <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{remove.error.message}</p> : null}
        <label htmlFor="delete-store-password" className="text-xs font-medium text-ink-soft">Sua senha do Master *</label>
        <Input
          id="delete-store-password"
          type="password"
          autoComplete="current-password"
          autoFocus
          className="mt-1"
          value={password}
          onChange={event => setPassword(event.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}
