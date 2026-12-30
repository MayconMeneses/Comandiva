import { UtensilsCrossed } from "lucide-react";
import { useState } from "react";

/** Foto do cardápio; sem foto (ou com foto quebrada) mostra um talher neutro no mesmo espaço. */
export default function Photo({ src, alt = "", className = "", lazy = true, style }: { src?: string | null; alt?: string; className?: string; lazy?: boolean; style?: React.CSSProperties }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || broken === src) return <span className={`sf-photo sf-photo-empty ${className}`} style={style} aria-hidden="true"><UtensilsCrossed /></span>;
  return <img src={src} alt={alt} className={`sf-photo ${className}`} style={style} loading={lazy ? "lazy" : undefined} decoding="async" onError={() => setBroken(src)} />;
}
