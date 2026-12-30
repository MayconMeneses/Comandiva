import { whatsAppHref } from "@/components/WhatsAppButton";
import { ArrowLeft, MessageCircle } from "lucide-react";

/** Topo das telas depois do cardápio: voltar, título e ajuda pelo WhatsApp. */
export default function TopBar({ title, phone, message, onBack }: { title: string; phone?: string | null; message: string; onBack: () => void }) {
  const href = whatsAppHref(phone, message);
  return <header className="sf-top"><button type="button" aria-label="Voltar ao cardápio" onClick={onBack}><ArrowLeft /></button><h1>{title}</h1>{href && <a href={href} target="_blank" rel="noopener noreferrer" aria-label="Falar no WhatsApp"><MessageCircle /></a>}</header>;
}
