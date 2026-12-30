import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orderItems, orders, restaurantTables, tableBillPayments, tableSessions } from "../drizzle/schema";
import { getDb } from "./db/client";
import { recordBillPayment } from "./db/tableSessions";
import { insertPricedOrder } from "./routers/order";

/**
 * Roda contra um MySQL de verdade (`DATABASE_URL`), não mock — mesmo
 * raciocínio de order-idempotency-real-db.test.ts: só um banco real prova
 * que um `ER_DUP_ENTRY` capturado não invalida a chamada (o `code` do driver
 * vem em `error.cause`, comportamento específico do mysql2/InnoDB). Pula
 * sozinho se DATABASE_URL não estiver configurada.
 *
 * Fase C do offline-first do painel admin (recordBillPayment era o único
 * ponto genuinamente inseguro sob retry — sem trava, sem transação, sem
 * dedupe, antes desta mudança).
 * `tableBillPayments` não usa FK de verdade (schema não declara nenhuma) —
 * um `tableSessionId` fictício é seguro pra este teste, mesmo padrão de
 * `customerId: 999999` em order-idempotency-real-db.test.ts.
 */
describe.skipIf(!process.env.DATABASE_URL)("recordBillPayment — idempotência contra MySQL real", () => {
  // recordBillPayment agora exige uma comanda REAL e aberta (e trava a mesa),
  // então o teste cria uma mesa + comanda descartáveis e apaga no fim.
  let FAKE_SESSION_ID = 0;
  let testTableId = 0;
  let testOrderId = 0;
  const insertedPaymentOperationIds: string[] = [];

  beforeAll(async () => {
    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL configurada mas getDb() retornou null — checar conexão.");
    const now = Date.now();
    const table = await db.insert(restaurantTables).values({ label: "TESTE-PAGTO", qrToken: `t${now}`.slice(0, 24), createdAt: now, updatedAt: now });
    testTableId = Number(table[0].insertId);
    const session = await db.insert(tableSessions).values({ tableId: testTableId, status: "OPEN", openedAt: now, createdAt: now, updatedAt: now });
    FAKE_SESSION_ID = Number(session[0].insertId);
    // O pagamento não passa do saldo, então a comanda precisa de um pedido.
    const priced = {
      items: [{ product: { id: 999999, name: "Produto de teste (pagamento)" }, quantity: 1, note: undefined, addons: [], unitPriceCents: 5000, lineTotalCents: 5000 }],
      deliveryRoute: undefined, subtotalCents: 5000, deliveryFeeCents: 0, discountCents: 0, totalCents: 5000,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    const { orderId } = await db.transaction(tx => insertPricedOrder({ db: tx, priced, fulfillmentType: "DINE_IN", origin: "GARCOM", paymentMethod: "CASH", customerId: 999999, customerName: "Cliente de teste (pagamento)", customerPhone: "85999990000", now, tableSessionId: FAKE_SESSION_ID }));
    testOrderId = orderId;
  });

  afterAll(async () => {
    const db = await getDb();
    if (!db) return;
    for (const clientOperationId of insertedPaymentOperationIds) {
      await db.delete(tableBillPayments).where(eq(tableBillPayments.clientOperationId, clientOperationId));
    }
    if (testOrderId) {
      await db.delete(orderItems).where(eq(orderItems.orderId, testOrderId));
      await db.delete(orders).where(eq(orders.id, testOrderId));
    }
    if (FAKE_SESSION_ID) await db.delete(tableSessions).where(eq(tableSessions.id, FAKE_SESSION_ID));
    if (testTableId) await db.delete(restaurantTables).where(eq(restaurantTables.id, testTableId));
  });

  it("duas chamadas com o mesmo clientOperationId não duplicam o registro de pagamento", async () => {
    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL configurada mas getDb() retornou null — checar conexão.");
    const operationId = `test-bill-idem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    insertedPaymentOperationIds.push(operationId);

    await recordBillPayment(FAKE_SESSION_ID, { method: "PIX", amountCents: 1500, clientOperationId: operationId });
    // Segunda chamada, MESMO operationId — simula um retry automático depois
    // de queda de conexão (a resposta da primeira se perdeu, mas o insert já
    // tinha commitado). Não deve lançar nem duplicar.
    await recordBillPayment(FAKE_SESSION_ID, { method: "PIX", amountCents: 1500, clientOperationId: operationId });

    const rows = await db.select().from(tableBillPayments).where(eq(tableBillPayments.clientOperationId, operationId));
    expect(rows).toHaveLength(1);
  });

  it("duas chamadas com clientOperationId DIFERENTE criam dois registros distintos (comportamento normal preservado)", async () => {
    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL configurada mas getDb() retornou null — checar conexão.");
    const operationIdA = `test-bill-idem-a-${Date.now()}`;
    const operationIdB = `test-bill-idem-b-${Date.now()}`;
    insertedPaymentOperationIds.push(operationIdA, operationIdB);

    await recordBillPayment(FAKE_SESSION_ID, { method: "CASH", amountCents: 1000, clientOperationId: operationIdA });
    await recordBillPayment(FAKE_SESSION_ID, { method: "CASH", amountCents: 1000, clientOperationId: operationIdB });

    const rowsA = await db.select().from(tableBillPayments).where(eq(tableBillPayments.clientOperationId, operationIdA));
    const rowsB = await db.select().from(tableBillPayments).where(eq(tableBillPayments.clientOperationId, operationIdB));
    expect(rowsA).toHaveLength(1);
    expect(rowsB).toHaveLength(1);
  });

  it("dois pagamentos do saldo inteiro ao mesmo tempo: só um entra", async () => {
    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL configurada mas getDb() retornou null — checar conexão.");
    const bill = async () => (await db.select().from(tableBillPayments).where(eq(tableBillPayments.tableSessionId, FAKE_SESSION_ID))).reduce((sum, row) => sum + row.amountCents, 0);
    const amountCents = 5000 - (await bill());
    const operationIds = ["x", "y"].map(suffix => `test-bill-race-${suffix}-${Date.now()}`);
    insertedPaymentOperationIds.push(...operationIds);
    const results = await Promise.allSettled(operationIds.map(clientOperationId => recordBillPayment(FAKE_SESSION_ID, { method: "PIX", amountCents, clientOperationId })));
    expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await bill()).toBe(5000);
    // Devolve o saldo para o teste seguinte.
    for (const id of operationIds) await db.delete(tableBillPayments).where(eq(tableBillPayments.clientOperationId, id));
  });

  it("sem clientOperationId, comportamento idêntico a antes — sempre insere um registro novo", async () => {
    const db = await getDb();
    if (!db) throw new Error("DATABASE_URL configurada mas getDb() retornou null — checar conexão.");
    await recordBillPayment(FAKE_SESSION_ID, { method: "CARD_ON_DELIVERY", amountCents: 500 });
    await recordBillPayment(FAKE_SESSION_ID, { method: "CARD_ON_DELIVERY", amountCents: 500 });

    const rows = await db.select().from(tableBillPayments).where(eq(tableBillPayments.tableSessionId, FAKE_SESSION_ID));
    const nullOperationIdRows = rows.filter(row => row.clientOperationId === null && row.amountCents === 500 && row.method === "CARD_ON_DELIVERY");
    expect(nullOperationIdRows.length).toBeGreaterThanOrEqual(2);
    // Limpeza direta (não tem clientOperationId pra filtrar no afterAll).
    for (const row of nullOperationIdRows) await db.delete(tableBillPayments).where(eq(tableBillPayments.id, row.id));
  });
});
