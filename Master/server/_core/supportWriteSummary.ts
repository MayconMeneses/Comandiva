import { z } from "zod";

/**
 * Resumo SEGURO de uma alteração feita em Modo Suporte, montado pelo deployment do
 * restaurante e validado aqui antes de ir para a auditoria. O Master nunca guarda dado
 * operacional: o resumo só pode ter nomes de campos, ids numéricos, códigos curtos e
 * booleanos. Texto livre (nome, telefone, e-mail, endereço, observação, dado de pagamento)
 * não passa neste schema; se vier, a chamada inteira é recusada.
 */
const KEY = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/);
const SAFE_INT = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const SAFE_CODE = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);

function atMost(max: number) {
  return (value: Record<string, unknown>) => Object.keys(value).length <= max;
}

export const supportWriteSummarySchema = z
  .object({
    fields: z.array(KEY).max(40),
    ids: z.record(KEY, z.union([SAFE_INT, z.array(SAFE_INT).max(20)])).refine(atMost(20)),
    codes: z.record(KEY, SAFE_CODE).refine(atMost(20)),
    flags: z.record(KEY, z.boolean()).refine(atMost(20)),
  })
  .strict();

export type SupportWriteSummary = z.infer<typeof supportWriteSummarySchema>;

export const supportProcedurePathSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_.]{0,99}$/);
