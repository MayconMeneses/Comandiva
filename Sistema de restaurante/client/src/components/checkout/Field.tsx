import type { InputHTMLAttributes, ReactNode } from "react";

/** Campo com o nome sempre visível em cima (o texto de exemplo some ao digitar). */
export default function Field({ id, label, wide, hint, children, ...input }: { id: string; label: string; wide?: boolean; hint?: ReactNode; children?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return <div className={`sf-field ${wide ? "sf-field-wide" : ""}`}><label htmlFor={id}>{label}</label><input id={id} {...input} />{hint && <small>{hint}</small>}{children}</div>;
}
