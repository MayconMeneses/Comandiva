import { postSignedToTecnocel } from "./tecnocelProvision";

/** Libera, para uma loja que já existe no Tecnocel, um e-mail de login usado em outra (PLATFORM_API.md 3.1.2). */
export async function releaseTecnocelEmail(input: { clientId: number; email: string; operator: string }): Promise<{ ok: true } | { ok: false; message: string }> {
  const response = await postSignedToTecnocel("/platform/stores/release-email", { action: "release-email", ...input });
  if (response === "not_configured") return { ok: false, message: "A ligação com o Tecnocel não está configurada." };
  if (response?.status === 200) return { ok: true };
  if (response?.status === 404) return { ok: false, message: "Esta loja ainda não existe no Tecnocel. Use \"Reenviar cadastro\" antes." };
  return { ok: false, message: "O Tecnocel não respondeu ou recusou a liberação. Nada mudou." };
}
