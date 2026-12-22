import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { orderChangeLogs, orderStatusHistory, orders } from "../../../drizzle/schema";
import { kitchenNumber } from "../../../shared/orderDomain";
import { getDb } from "../../db";
import { requireAnyFeature, restaurantProcedure, router } from "../../_core/trpc";

/** Por quanto tempo a cozinha ainda pode desfazer um "pronto" digitado errado. */
export const UNDO_READY_MS = 5 * 60 * 1000;

const kitchenProcedure = restaurantProcedure
  .use(requireAnyFeature(["kitchen"]))
  .input(z.object({ orderId: z.number().int().positive(), deviceId: z.string().min(8).max(64).regex(/^[a-zA-Z0-9-]+$/).optional() }));

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
  return db;
}

/**
 * A cozinha só diz "ficou pronto"/"desfazer". Em mesa e retirada, pronto é o
 * status READY_FOR_PICKUP; em entrega o status continua PREPARING (com
 * `readyAt`), porque "Saiu para entrega" só é verdade quando o entregador sai —
 * quem registra isso é o atendente.
 */
export const adminKitchenRouter = router({
  // Repetir é seguro (teclado apertado duas vezes, reenvio depois de queda de rede).
  markOrderReady: kitchenProcedure.mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    return db.transaction(async tx => {
      const [row] = await tx.select().from(orders).where(eq(orders.id, input.orderId)).limit(1).for("update");
      if (!row || row.archivedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
      if (row.status === "CANCELLED") throw new TRPCError({ code: "BAD_REQUEST", message: `O pedido ${kitchenNumber(row.id)} foi cancelado.` });
      if (row.status === "PENDING") throw new TRPCError({ code: "BAD_REQUEST", message: `O pedido ${kitchenNumber(row.id)} ainda não foi aceito.` });
      if (row.readyAt || (row.status !== "ACCEPTED" && row.status !== "PREPARING")) return { success: true, alreadyReady: true };

      const now = Date.now();
      const status = row.fulfillmentType === "DELIVERY" ? "PREPARING" as const : "READY_FOR_PICKUP" as const;
      await tx.update(orders).set({ status, preparingAt: row.preparingAt ?? now, readyAt: now, updatedAt: now }).where(eq(orders.id, row.id));
      if (status !== row.status) await tx.insert(orderStatusHistory).values({ orderId: row.id, status, note: null, changedByUserId: ctx.user?.id ?? null, deviceId: input.deviceId ?? null, createdAt: now });
      await tx.insert(orderChangeLogs).values({ orderId: row.id, changedByUserId: ctx.user?.id ?? null, changeType: "KITCHEN_READY", details: JSON.stringify({}), createdAt: now });
      return { success: true, alreadyReady: false };
    });
  }),
  undoOrderReady: kitchenProcedure.mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    return db.transaction(async tx => {
      const [row] = await tx.select().from(orders).where(eq(orders.id, input.orderId)).limit(1).for("update");
      if (!row || row.archivedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
      if (!row.readyAt && row.status === "PREPARING") return { success: true };
      if (!row.readyAt || (row.status !== "READY_FOR_PICKUP" && row.status !== "PREPARING")) throw new TRPCError({ code: "BAD_REQUEST", message: `O pedido ${kitchenNumber(row.id)} já saiu, não dá para desfazer.` });
      const now = Date.now();
      if (now - row.readyAt > UNDO_READY_MS) throw new TRPCError({ code: "BAD_REQUEST", message: `Passou o tempo de desfazer o pedido ${kitchenNumber(row.id)}. Avise o atendente.` });
      await tx.update(orders).set({ status: "PREPARING", readyAt: null, updatedAt: now }).where(eq(orders.id, row.id));
      if (row.status !== "PREPARING") await tx.insert(orderStatusHistory).values({ orderId: row.id, status: "PREPARING", note: null, changedByUserId: ctx.user?.id ?? null, deviceId: input.deviceId ?? null, createdAt: now });
      await tx.insert(orderChangeLogs).values({ orderId: row.id, changedByUserId: ctx.user?.id ?? null, changeType: "KITCHEN_READY_UNDONE", details: JSON.stringify({}), createdAt: now });
      return { success: true };
    });
  }),
});
