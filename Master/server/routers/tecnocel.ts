import { TRPCError } from "@trpc/server";
import { tecnocelBillingSummary } from "../db/tecnocelBilling";
import { restaurantProcedure, router } from "../_core/trpc";

/**
 * Chamadas só da instância do Tecnocel (chave da loja). Um restaurante do Comandiva recebe FORBIDDEN: o resumo fala
 * de regras (teste no cadastro, valor por loja) que só valem para a loja de celular.
 */
const tecnocelProcedure = restaurantProcedure.use(({ ctx, next }) => {
  if (ctx.restaurant.systemKey !== "tecnocel") throw new TRPCError({ code: "FORBIDDEN", message: "Disponível só para lojas do Tecnocel." });
  return next();
});

export const tecnocelRouter = router({
  billingSummary: tecnocelProcedure.query(({ ctx }) => tecnocelBillingSummary(ctx.restaurant.id)),
});
