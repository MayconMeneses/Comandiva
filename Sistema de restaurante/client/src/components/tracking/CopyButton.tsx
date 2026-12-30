import { copyToClipboard } from "@/lib/clipboard";
import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

export default function CopyButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState<"idle" | "ok" | "failed">("idle");
  useEffect(() => {
    if (result === "idle") return;
    const timer = window.setTimeout(() => setResult("idle"), 4000);
    return () => window.clearTimeout(timer);
  }, [result]);
  return <><button type="button" className="sf-main sf-main-center" onClick={() => void copyToClipboard(text).then(ok => setResult(ok ? "ok" : "failed"))}>{result === "ok" ? <Check /> : <Copy />}<span>{result === "ok" ? "Copiado" : label}</span></button>
    <p role="status" className="sf-hint">{result === "ok" ? "Agora abra o aplicativo do seu banco e cole." : result === "failed" ? "Não deu para copiar. Segure o dedo no código e copie." : ""}</p></>;
}
