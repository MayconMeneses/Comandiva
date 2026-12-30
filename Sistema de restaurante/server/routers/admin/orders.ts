import { getLicenseSnapshot } from "../../_core/license";
import { printsReceiptOnAccept } from "../../../shared/kitchenTv";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { orderChangeLogs, orderStatusHistory, orders, payments, printJobs } from "../../../drizzle/schema";
import { ALLOWED_STATUS_TRANSITIONS, CANCEL_REASON_REQUIRED_FROM, MIN_CANCEL_REASON_LENGTH, STATUS_LABELS, endOfDayInRestaurantTimezone, startOfDayInRestaurantTimezone } from "../../../shared/orderDomain";
import { getAdminOrders, getDashboardMetrics, getDb, getOrderWithDetails, getRevenueTrend, getStoreSettings } from "../../db";
import { adminProcedure, assertFeatureAvailable, restaurantProcedure, restaurantProcedureFor, router } from "../../_core/trpc";
import { getOrderHistoryFloor, isOrderHistoryLimitedByPlan, STAFF_ORDER_WINDOW_MS } from "../../_core/orderHistoryWindow";
import { ENV } from "../../_core/env";
import { assertRealImageMatchesDeclaredType, keyFromPublicUrl, storageGetSignedUrl, storagePut } from "../../storage";
import { orderInfoSchema, statusSchema } from "./shared";

export const adminOrdersRouter = router({
  // Recebe só a INTENÇÃO do período ("hoje"/"7 dias"/"30 dias"/uma data
  // específica) e calcula startAt/endAt aqui, sempre no fuso do restaurante
  // (America/Fortaleza) — nunca aceita startAt/endAt prontos do cliente, que
  // dependia do fuso de quem estivesse com o navegador aberto (ver auditoria
  // V-25: um admin em Modo Suporte ou o dono viajando em outro fuso via um
  // "hoje" errado).
  dashboard: restaurantProcedureFor("reports").input(z.object({ range: z.enum(["today", "7days", "30days", "custom"]).default("today"), customDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).optional()).query(async ({ input }) => {
    const range = input?.range ?? "today";
    const now = Date.now();
    const requested = range === "custom" && input?.customDate
      ? { startAt: startOfDayInRestaurantTimezone(0, new Date(`${input.customDate}T12:00:00Z`)), endAt: endOfDayInRestaurantTimezone(input.customDate) }
      : { startAt: startOfDayInRestaurantTimezone(range === "today" ? 0 : range === "7days" ? 7 : 30), endAt: now };
    // Plano sem histórico completo: o período pedido nunca recua além das últimas 24 h.
    const floor = (await isOrderHistoryLimitedByPlan()) ? now - STAFF_ORDER_WINDOW_MS : undefined;
    const startAt = Math.max(requested.startAt, floor ?? 0);
    const endAt = requested.endAt;
    const [metrics, recentOrders, rawSettings] = await Promise.all([
      getDashboardMetrics(startAt, endAt),
      getAdminOrders({ limit: 10, startAt: floor }),
      getStoreSettings(),
    ]);
    // dashboard só exige a permissão "reports" (e também é lido em Modo
    // Suporte) — chave/QR Pix não podem viajar nessa resposta; quem precisa
    // deles de verdade (tela de Conta) usa admin.getAccountSettings, que exige
    // adminOnlyProcedure de verdade (nunca staff, nunca Modo Suporte).
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructuring só pra EXCLUIR essas 2 chaves do resto (ver comentário acima), não são "esquecidas"
    const settings = rawSettings ? (({ pixKey: _pixKey, pixQrCodeUrl: _pixQrCodeUrl, ...safeSettings }) => safeSettings)(rawSettings) : rawSettings;
    return { ...metrics, recentOrders, settings, startAt, endAt };
  }),
  revenueTrend: restaurantProcedureFor("reports").input(z.object({ granularity: z.enum(["week", "month", "year"]).default("week") })).query(async ({ input }) => {
    if (await isOrderHistoryLimitedByPlan()) await assertFeatureAvailable("order_history");
    return getRevenueTrend(input.granularity);
  }),
  orders: restaurantProcedure.input(z.object({ status: statusSchema.optional(), startAt: z.number().optional(), endAt: z.number().optional(), limit: z.number().int().min(1).max(100).default(50) }).optional()).query(async ({ input, ctx }) => {
    // Atendente sem "relatórios" só enxerga as últimas 24 h, qualquer que seja o período pedido.
    const floor = await getOrderHistoryFloor(ctx);
    const startAt = floor === undefined ? input?.startAt : Math.max(input?.startAt ?? 0, floor);
    return getAdminOrders({ limit: input?.limit ?? 50, status: input?.status, startAt, endAt: input?.endAt });
  }),
  orderDetail: restaurantProcedure.input(z.object({ orderId: z.number().int().positive() })).query(async ({ input, ctx }) => {
    const order = await getOrderWithDetails(input.orderId);
    if (!order) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
    const floor = await getOrderHistoryFloor(ctx);
    // Mesma resposta de "não encontrado": não confirma a existência de pedido antigo pra quem não pode ver.
    if (floor !== undefined && order.createdAt < floor) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
    return order;
  }),
  updateOrderInfo: adminProcedure.input(orderInfoSchema).mutation(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    const [current] = await db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1);
    if (!current || current.archivedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
    const now = Date.now();
    const address = input.address;
    await db.update(orders).set({
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerNote: input.customerNote?.trim() || null,
      internalNote: input.internalNote?.trim() || null,
      deliveryRouteName: input.deliveryRouteName?.trim() || null,
      ...(address ? {
        deliveryPostalCode: address.postalCode || null,
        deliveryStreet: address.street,
        deliveryNumber: address.number,
        deliveryComplement: address.complement || null,
        deliveryNeighborhood: address.neighborhood,
        deliveryCity: address.city,
        deliveryState: address.state,
        deliveryReference: address.reference || null,
      } : {}),
      updatedAt: now,
    }).where(eq(orders.id, input.orderId));
    await db.insert(orderChangeLogs).values({ orderId: input.orderId, changedByUserId: ctx.user?.id ?? null, changeType: "ORDER_INFO_UPDATED", details: JSON.stringify({ fields: ["cliente", "telefone", "observações", "endereço", "rota"] }), createdAt: now });
    return getOrderWithDetails(input.orderId);
  }),
  // Anexo de pedido (ex.: comprovante de pagamento) fica num prefixo do
  // bucket que NÃO é público (ver server/storage.ts) — a URL salva em
  // orders.adminAttachmentUrl não é mais acessível direto, só via link
  // assinado de curta duração, gerado sob demanda pra quem já está
  // autenticado como admin.
  getAttachmentSignedUrl: adminProcedure.input(z.object({ orderId: z.number().int().positive() })).query(async ({ input }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    const [current] = await db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1);
    if (!current?.adminAttachmentUrl) return null;
    return { url: await storageGetSignedUrl(keyFromPublicUrl(current.adminAttachmentUrl)) };
  }),
  uploadOrderAttachment: adminProcedure.input(z.object({ orderId: z.number().int().positive(), filename: z.string().min(1).max(160), contentType: z.enum(["image/jpeg", "image/png", "image/webp"]), dataBase64: z.string().min(8).max(3_000_000) })).mutation(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    const [current] = await db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1);
    if (!current || current.archivedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
    const bytes = Buffer.from(input.dataBase64, "base64");
    if (!bytes.length || bytes.length > 2_000_000) throw new TRPCError({ code: "BAD_REQUEST", message: "Envie uma imagem de até 2 MB." });
    await assertRealImageMatchesDeclaredType(bytes, input.contentType);
    const safeFilename = input.filename.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-120);
    const stored = await storagePut(`orders/${input.orderId}/${Date.now()}-${safeFilename}`, bytes, input.contentType);
    const now = Date.now();
    await db.update(orders).set({ adminAttachmentUrl: stored.url, adminAttachmentLabel: input.filename.slice(0, 160), updatedAt: now }).where(eq(orders.id, input.orderId));
    await db.insert(orderChangeLogs).values({ orderId: input.orderId, changedByUserId: ctx.user?.id ?? null, changeType: "ATTACHMENT_UPDATED", details: JSON.stringify({ filename: input.filename.slice(0, 160) }), createdAt: now });
    return getOrderWithDetails(input.orderId);
  }),
  deleteOrderAttachment: adminProcedure.input(z.object({ orderId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    const [current] = await db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1);
    if (!current || current.archivedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
    const now = Date.now();
    await db.update(orders).set({ adminAttachmentUrl: null, adminAttachmentLabel: null, updatedAt: now }).where(eq(orders.id, input.orderId));
    await db.insert(orderChangeLogs).values({ orderId: input.orderId, changedByUserId: ctx.user?.id ?? null, changeType: "ATTACHMENT_REMOVED", details: JSON.stringify({}), createdAt: now });
    return getOrderWithDetails(input.orderId);
  }),
  clearOrderNotes: adminProcedure.input(z.object({ orderId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    const [current] = await db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1);
    if (!current || current.archivedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
    const now = Date.now();
    await db.update(orders).set({ customerNote: null, internalNote: null, updatedAt: now }).where(eq(orders.id, input.orderId));
    await db.insert(orderChangeLogs).values({ orderId: input.orderId, changedByUserId: ctx.user?.id ?? null, changeType: "ORDER_NOTES_CLEARED", details: JSON.stringify({ fields: ["customerNote", "internalNote"] }), createdAt: now });
    return getOrderWithDetails(input.orderId);
  }),
  // Registro manual de estorno — o dinheiro em si é devolvido fora do sistema
  // (painel do gateway/Pix na mão); aqui fica o rastro de quem/quando/motivo,
  // e o status do pagamento passa a refletir a realidade (evita mostrar um
  // pagamento estornado como "pago" pro resto da equipe).
  // Mesma classe de corrida já fechada em updateOrderStatus (ver comentário
  // detalhado logo abaixo): antes, o SELECT que determinava `payment` rodava
  // FORA da transação — duas chamadas quase simultâneas (duplo clique, ou
  // duas abas) podiam ambas ler status "PAID", ambas passar pela checagem e
  // ambas escrever, duplicando a linha de auditoria em `orderChangeLogs`
  // (não duplica reembolso de dinheiro de verdade — nenhuma API de gateway é
  // chamada aqui, só registro interno). Agora a leitura+checagem+escrita
  // inteira roda dentro de UMA transação com a linha do pagamento travada
  // (SELECT...FOR UPDATE), mesmo padrão de updateOrderStatus.
  markPaymentRefunded: adminProcedure.input(z.object({ orderId: z.number().int().positive(), reason: z.string().trim().min(3, "Descreva o motivo do estorno.").max(500) })).mutation(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    await db.transaction(async tx => {
      const [payment] = await tx.select().from(payments).where(eq(payments.orderId, input.orderId)).limit(1).for("update");
      if (!payment) throw new TRPCError({ code: "NOT_FOUND", message: "Pagamento não encontrado para este pedido." });
      if (payment.status !== "PAID") throw new TRPCError({ code: "BAD_REQUEST", message: `Só é possível marcar como reembolsado um pagamento com status "Pago" (status atual: ${payment.status}).` });
      const now = Date.now();
      await tx.update(payments).set({ status: "REFUNDED", refundedAt: now, refundedByUserId: ctx.user?.id ?? null, refundReason: input.reason, updatedAt: now }).where(eq(payments.id, payment.id));
      await tx.insert(orderChangeLogs).values({ orderId: input.orderId, changedByUserId: ctx.user?.id ?? null, changeType: "PAYMENT_REFUNDED", details: JSON.stringify({ amountCents: payment.amountCents, reason: input.reason }), createdAt: now });
    });
    return getOrderWithDetails(input.orderId);
  }),
  // Baixa manual de um pagamento que ficou pendente (ou vencido) e foi recebido
  // por fora: sem ela, concluir o pedido não dava baixa em Pix do gateway,
  // cartão online ou Pix pela chave já removida, e ele ficava pendente para
  // sempre. Qualquer conta da equipe confirma o que é recebido em mãos (o mesmo
  // que já acontece ao concluir o pedido); passar por cima de uma cobrança do
  // gateway é só do administrador.
  registerPaymentReceived: restaurantProcedure.input(z.object({ orderId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    const floor = await getOrderHistoryFloor(ctx);
    await db.transaction(async tx => {
      // Pedido travado antes do pagamento, na mesma ordem de updateOrderStatus.
      const [order] = await tx.select().from(orders).where(eq(orders.id, input.orderId)).limit(1).for("update");
      if (!order || order.archivedAt || (floor !== undefined && order.createdAt < floor)) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
      if (order.status === "CANCELLED") throw new TRPCError({ code: "BAD_REQUEST", message: "Pedido cancelado não recebe pagamento." });
      const [payment] = await tx.select().from(payments).where(eq(payments.orderId, input.orderId)).limit(1).for("update");
      if (!payment) throw new TRPCError({ code: "NOT_FOUND", message: "Pagamento não encontrado para este pedido." });
      if (payment.status !== "PENDING" && payment.status !== "EXPIRED") throw new TRPCError({ code: "BAD_REQUEST", message: "Só é possível registrar um pagamento pendente ou vencido. Atualize a tela e confira." });
      if (ctx.user?.role === "staff" && (payment.method === "CARD_ONLINE" || payment.providerReference)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Pagamento online: só o administrador pode registrar o recebimento." });
      }
      const now = Date.now();
      // O dinheiro não veio da cobrança online: sem soltar a referência, o cliente
      // pagando essa cobrança depois passaria por aviso repetido, sem alerta de
      // pagamento em dobro. A referência antiga fica na auditoria.
      await tx.update(payments).set({ status: "PAID", providerReference: null, paidAt: now, updatedAt: now }).where(eq(payments.id, payment.id));
      await tx.update(orders).set({ paymentStatus: "PAID", updatedAt: now }).where(eq(orders.id, input.orderId));
      await tx.insert(orderChangeLogs).values({ orderId: input.orderId, changedByUserId: ctx.user?.id ?? null, changeType: "PAYMENT_RECEIVED", details: JSON.stringify({ amountCents: payment.amountCents, method: payment.method, previousStatus: payment.status, providerReference: payment.providerReference }), createdAt: now });
    });
    return { success: true };
  }),
  // Mesma corrida/mesmo fix de markPaymentRefunded acima: SELECT+checagem+
  // escrita dentro de uma única transação, com a linha do pedido travada —
  // sem isso, duas chamadas quase simultâneas pra arquivar o mesmo pedido
  // podiam ambas passar pela checagem "ainda não arquivado" e ambas
  // escrever, duplicando a linha de auditoria ORDER_ARCHIVED.
  archiveOrder: adminProcedure.input(z.object({ orderId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    await db.transaction(async tx => {
      const [current] = await tx.select().from(orders).where(eq(orders.id, input.orderId)).limit(1).for("update");
      if (!current || current.archivedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
      if (current.status !== "COMPLETED" && current.status !== "CANCELLED") throw new TRPCError({ code: "BAD_REQUEST", message: "Conclua ou cancele o pedido antes de removê-lo da lista." });
      const now = Date.now();
      await tx.update(orders).set({ archivedAt: now, updatedAt: now }).where(eq(orders.id, input.orderId));
      await tx.insert(orderChangeLogs).values({ orderId: input.orderId, changedByUserId: ctx.user?.id ?? null, changeType: "ORDER_ARCHIVED", details: JSON.stringify({ status: current.status }), createdAt: now });
    });
    return { success: true };
  }),
  updateOrderStatus: restaurantProcedure.input(z.object({
    orderId: z.number().int().positive(),
    status: statusSchema,
    note: z.string().max(500).optional(),
    // Os dois campos abaixo são opcionais de propósito (retrocompatíveis —
    // nenhum chamador antigo/externo quebra por não enviá-los). Fase 4
    // offline-first (painel da equipe): ver auditoria de corrida de escrita
    // logo abaixo.
    expectedStatus: statusSchema.optional(),
    deviceId: z.string().min(8).max(64).regex(/^[a-zA-Z0-9-]+$/).optional(),
  })).mutation(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    // Em "só TV" (Master) a cozinha não recebe papel. Lido antes da transação, para não segurar a trava do pedido.
    const queuesReceipt = input.status === "ACCEPTED" && ENV.printQueueEnabled && printsReceiptOnAccept((await getLicenseSnapshot()).kitchenTv);
    // Pix pela chave do restaurante é recebido em mãos; o do gateway, só o webhook confirma.
    const manualPix = input.status === "COMPLETED" && Boolean((await getStoreSettings())?.pixKey?.trim());
    // Toda a leitura+validação+escrita roda dentro de UMA transação, com a
    // linha do pedido travada (SELECT...FOR UPDATE, mesmo padrão de
    // lockLicenseSingletonRow em server/db/license.ts) — antes, o SELECT que
    // determinava `current` rodava FORA da transação, então duas chamadas
    // quase simultâneas (dois dispositivos da equipe no mesmo pedido, ex.:
    // celular na cozinha + tablet no balcão) liam o mesmo status "atual",
    // ambas validavam a transição contra ele, e ambas escreviam — a última
    // vencia silenciosamente. Cenário real: dispositivo A aceita e já inicia
    // o preparo (PENDING→ACCEPTED→PREPARING); dispositivo B, com a tela
    // ainda desatualizada mostrando PENDING, manda CANCELLED — como CANCELLED
    // é alcançável de PENDING/ACCEPTED/PREPARING, o cancelamento passava e
    // cancelava silenciosamente um pedido que já estava em preparo.
    await db.transaction(async tx => {
      const [row] = await tx.select().from(orders).where(eq(orders.id, input.orderId)).limit(1).for("update");
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Pedido não encontrado." });
      // expectedStatus é o status que a TELA do dispositivo achava que o
      // pedido tinha antes de mandar a mutação. Se divergir do que está
      // travado agora no banco, outro dispositivo já mudou o pedido nesse
      // meio-tempo — rejeita como conflito em vez de aplicar a transição
      // cegamente em cima de uma tela desatualizada. Só rejeita quando o
      // chamador manda o campo (retrocompatível) e quando o divergente é de
      // fato OUTRO valor — um resubmit do mesmo dispositivo com o mesmo
      // expectedStatus, se ainda não tiver sido processado, segue normal.
      // Texto neutro de propósito (não presume "outra pessoa"/"outro
      // dispositivo"): depois de uma reconexão (Fase C offline-first, ver
      // este CONFLICT pode ser a PRÓPRIA tentativa anterior deste mesmo
      // dispositivo que na verdade já tinha dado certo (só a resposta se
      // perdeu na queda) — não uma corrida real com outro dispositivo.
      if (input.expectedStatus && input.expectedStatus !== row.status) {
        throw new TRPCError({ code: "CONFLICT", message: `Esse pedido já foi atualizado — o status atual é "${STATUS_LABELS[row.status]}".` });
      }
      if (!ALLOWED_STATUS_TRANSITIONS[row.status].includes(input.status)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `Não é possível alterar de “${STATUS_LABELS[row.status]}” para “${STATUS_LABELS[input.status]}”.` });
      }
      if (input.status === "CANCELLED" && CANCEL_REASON_REQUIRED_FROM.includes(row.status) && (input.note?.trim().length ?? 0) < MIN_CANCEL_REASON_LENGTH) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o motivo do cancelamento." });
      }
      // Pra delivery/retirada em dinheiro, cartão na entrega ou Pix pela chave, "concluído"
      // e "pago" coincidem (recebe = paga na hora). Cobrança online não: concluir
      // o pedido não prova que o dinheiro entrou, e estornado continua estornado.
      // Numa mesa isso não vale: servir um prato não fecha a comanda, então o pagamento dela
      // só é marcado quando a conta é de fato fechada (ver server/db/tables.ts, closeTableSession).
      const [payment] = input.status === "COMPLETED"
        ? await tx.select().from(payments).where(eq(payments.orderId, input.orderId)).limit(1).for("update")
        : [];
      const receivedInHand = payment?.status === "PENDING" && (payment.method === "CASH" || payment.method === "CARD_ON_DELIVERY" || (manualPix && payment.method === "PIX" && !payment.providerReference));
      const autoMarksPaid = input.status === "COMPLETED" && row.fulfillmentType !== "DINE_IN" && receivedInHand;
      // Capturado só aqui (depois do lock), não antes de entrar na transação —
      // mesmo padrão de todas as funções de server/db/tableSessions.ts. Sob
      // contenção real (o cenário que este lock existe pra fechar), uma
      // chamada que ficou esperando o lock não deve carimbar o registro com
      // um instante anterior a quando ela de fato escreveu.
      const now = Date.now();
      // Aceitou, entrou em produção: a cozinha só olha a TV, ninguém lá aperta
      // "iniciar" (decisão do dono, 2026-12-22). O histórico guarda os dois passos.
      const entersProduction = input.status === "ACCEPTED";
      await tx.update(orders).set({
        status: entersProduction ? "PREPARING" : input.status,
        updatedAt: now,
        paymentStatus: autoMarksPaid ? "PAID" : row.paymentStatus,
        acceptedAt: input.status === "ACCEPTED" ? now : row.acceptedAt,
        preparingAt: entersProduction || input.status === "PREPARING" ? now : row.preparingAt,
        readyAt: input.status === "READY_FOR_PICKUP" ? now : row.readyAt,
        completedAt: input.status === "COMPLETED" ? now : row.completedAt,
        cancelledAt: input.status === "CANCELLED" ? now : row.cancelledAt,
      }).where(eq(orders.id, input.orderId));
      if (input.status === "COMPLETED") {
        const inHand = or(inArray(payments.method, ["CASH", "CARD_ON_DELIVERY"]), manualPix ? and(eq(payments.method, "PIX"), isNull(payments.providerReference)) : undefined);
        await tx.update(payments).set({ status: "PAID", paidAt: now, updatedAt: now }).where(and(eq(payments.orderId, input.orderId), eq(payments.status, "PENDING"), inHand));
      }
      // Só cancela cobranças ainda não pagas: um pagamento PAID continua PAID
      // para a equipe registrar o estorno (markPaymentRefunded) em vez de
      // apagar o registro de que o dinheiro entrou.
      if (input.status === "CANCELLED") await tx.update(payments).set({ status: "CANCELLED", updatedAt: now }).where(and(eq(payments.orderId, input.orderId), inArray(payments.status, ["PENDING", "EXPIRED"])));
      const historyEntry = { orderId: input.orderId, status: input.status, note: input.note ?? null, changedByUserId: ctx.user?.id ?? null, deviceId: input.deviceId ?? null, createdAt: now };
      await tx.insert(orderStatusHistory).values(entersProduction ? [historyEntry, { ...historyEntry, status: "PREPARING" as const, note: null, createdAt: now + 1 }] : [historyEntry]);
      if (queuesReceipt) {
        const fullOrder = await getOrderWithDetails(input.orderId, tx);
        await tx.insert(printJobs).values({ orderId: input.orderId, status: "PENDING", receiptPayload: JSON.stringify(fullOrder), attempts: 0, createdAt: now, updatedAt: now });
      }
      return row;
    });
    return getOrderWithDetails(input.orderId);
  }),
  pendingPrintJobs: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    return db.select().from(printJobs).where(eq(printJobs.status, "PENDING")).orderBy(printJobs.createdAt).limit(50);
  }),
  confirmPrintJob: adminProcedure.input(z.object({ printJobId: z.number().int().positive(), status: z.enum(["PRINTED", "FAILED"]), lastError: z.string().max(500).optional() })).mutation(async ({ input }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível" });
    const now = Date.now();
    await db.update(printJobs).set({ status: input.status, lastError: input.lastError ?? null, attempts: sql`${printJobs.attempts} + 1`, printedAt: input.status === "PRINTED" ? now : null, updatedAt: now }).where(eq(printJobs.id, input.printJobId));
    return { success: true };
  }),
});
