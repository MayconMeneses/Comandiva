import { z } from "zod";
import { normalizePhone } from "../../shared/orderDomain";

const phoneSchema = z.string().min(10).max(24).transform(normalizePhone).refine(value => value.length === 10 || value.length === 11, "Informe um telefone válido.");
// Defesa em profundidade contra XSS armazenado (auditoria V-39): nome e
// observação de cliente/pedido/mesa nunca deveriam aceitar "<"/">" — hoje
// nenhum sink de HTML cru existe no código (SPA React escapa tudo), mas
// essa barreira não pode depender só disso continuar verdade pra sempre.
const noHtmlChars = /^[^<>]*$/;
function safeText<T extends z.ZodString>(schema: T) {
  return schema.regex(noHtmlChars, "Não use os caracteres < ou >.");
}
const addressSchema = z.object({
  postalCode: z.string().max(12).optional(),
  street: z.string().min(2).max(180),
  number: z.string().min(1).max(30),
  complement: z.string().max(120).optional(),
  neighborhood: z.string().min(2).max(120),
  city: z.string().min(2).max(120),
  state: z.string().length(2).transform(value => value.toUpperCase()),
  reference: z.string().max(255).optional(),
});

export { addressSchema, phoneSchema, safeText };
