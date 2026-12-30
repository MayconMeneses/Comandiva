import { Dialog, DialogOverlay, DialogPanel, DialogTitle } from "@/components/ui/dialog";
import { useReturnFocus } from "@/hooks/useReturnFocus";
import { X } from "lucide-react";
import type { ReactNode } from "react";

/** Folha que sobe de baixo da tela. `closeFirst={false}` deixa o foco inicial no conteúdo (campo de busca). */
export default function Sheet({ title, onClose, cover, footer, closeFirst = true, children }: { title: string; onClose: () => void; cover?: ReactNode; footer?: ReactNode; closeFirst?: boolean; children: ReactNode }) {
  const returnFocus = useReturnFocus();
  const close = <button type="button" className="sf-close" aria-label="Fechar" onClick={onClose}><X /></button>;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogOverlay className="sf-shade" />
    <DialogPanel className="sf-sheet" aria-describedby={undefined} {...returnFocus}>
      {closeFirst && close}
      <div className="sf-scroll">{cover}<div className="sf-body"><DialogTitle asChild><h2>{title}</h2></DialogTitle>{children}</div></div>
      {footer && <div className="sf-actions">{footer}</div>}
      {!closeFirst && close}
    </DialogPanel></Dialog>;
}
