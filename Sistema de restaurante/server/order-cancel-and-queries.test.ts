import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import type { TrpcContext } from "./_core/context";
import { payments } from "../drizzle/schema";

/**
 * Cobre 3 correções: cancelar pedido não apaga pagamento PAID; catalog.product
 * devolve NOT_FOUND (TRPCError) em vez de Error cru; getAdminOrders /
 * getActiveOrdersByPhone filtram no WHERE (antes do limit). Alertas/Telegram
 * sempre mockados — nenhum teste envia mensagem de verdade.
 */
const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getOrderWithDetails: vi.fn(),
  getProductDetail: vi.fn(),
  getDbClient: vi.fn(),
  sendOwnerAlert: vi.fn(),
}));

vi.mock("./db", () => ({
  getDb: mocks.getDb,
  getOrderWithDetails: mocks.getOrderWithDetails,
  getAdminOrders: vi.fn(),
  getDashboardMetrics: vi.fn(),
  getRevenueTrend: vi.fn(),
  getStoreSettings: vi.fn(),
  getOrCreateLicenseCache: vi.fn(async () => null),
  getProductDetail: mocks.getProductDetail,
}));
vi.mock("./db/client", async importOriginal => ({ ...(await importOriginal<typeof import("./db/client")>()), getDb: mocks.getDbClient }));
vi.mock("./_core/alerts", () => ({ sendOwnerAlert: mocks.sendOwnerAlert }));

import { adminOrdersRouter } from "./routers/admin/orders";
import { catalogRouter } from "./routers/catalog";
import { getActiveOrdersByPhone, getAdminOrders, markOrderPaymentFailedByPublicCode, markOrderPaymentPaidByPublicCode } from "./db/orders";

const dialect = new MySqlDialect();
const render = (cond: unknown) => dialect.sqlToQuery(cond as SQL);

const adminContext = {
  user: { id: 1, openId: "admin", name: "Admin", email: "a@test.local", loginMethod: "local", role: "admin", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() },
  req: {}, res: {},
} as unknown as TrpcContext;

describe("cancelar pedido preserva pagamento PAID", () => {
  beforeEach(() => vi.clearAllMocks());

  it("o UPDATE de payments só atinge PENDING/EXPIRED", async () => {
    const paymentWheres: unknown[] = [];
    const queryable = () => ({
      select: () => ({ from: () => ({ where: () => ({ limit: () => {
        const rows = [{ id: 10, status: "PENDING", fulfillmentType: "DELIVERY", paymentMethod: "PIX", paymentStatus: "PAID" }];
        return { for: async () => rows, then: (res: (v: unknown) => void) => Promise.resolve(rows).then(res) };
      } }) }) }),
      update: (table: unknown) => ({ set: () => ({ where: async (cond: unknown) => { if (table === payments) paymentWheres.push(cond); } }) }),
      insert: () => ({ values: async () => [{ insertId: 1 }] }),
    });
    mocks.getDb.mockResolvedValue({ ...queryable(), transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(queryable()) });
    mocks.getOrderWithDetails.mockResolvedValue({});

    await adminOrdersRouter.createCaller(adminContext).updateOrderStatus({ orderId: 10, status: "CANCELLED" });

    expect(paymentWheres).toHaveLength(1);
    const q = render(paymentWheres[0]);
    expect(q.sql).toMatch(/in \(/i);
    expect(q.params).toEqual(expect.arrayContaining(["PENDING", "EXPIRED"]));
    expect(q.params).not.toContain("PAID");
  });
});

describe("catalog.product", () => {
  it("produto inexistente vira NOT_FOUND, não erro interno", async () => {
    mocks.getProductDetail.mockResolvedValue(undefined);
    await expect(catalogRouter.createCaller({} as TrpcContext).product({ productId: 99 })).rejects.toMatchObject({ code: "NOT_FOUND", message: "Produto não encontrado" });
  });
});

function fakeSelectDb(rowsByCall: unknown[][] = []) {
  const wheres: unknown[] = [];
  let call = 0;
  const db = {
    select: () => ({ from: () => ({ where: (cond: unknown) => {
      wheres.push(cond);
      const rows = rowsByCall[call++] ?? [];
      const chain: Record<string, unknown> = {
        orderBy: () => chain,
        limit: () => chain,
        for: () => chain,
        then: (res: (v: unknown) => void, rej?: (e: unknown) => void) => Promise.resolve(rows).then(res, rej),
      };
      return chain;
    } }) }),
    update: () => ({ set: () => ({ where: async (cond: unknown) => { wheres.push(cond); } }) }),
  };
  return { db, wheres };
}

describe("filtros no WHERE antes do limit", () => {
  beforeEach(() => vi.clearAllMocks());

  it("getAdminOrders exclui arquivados no WHERE", async () => {
    const { db, wheres } = fakeSelectDb();
    mocks.getDbClient.mockResolvedValue(db);
    await getAdminOrders({ limit: 50 });
    expect(render(wheres[0]).sql).toMatch(/archivedAt`? is null/i);
  });

  it("getActiveOrdersByPhone exclui COMPLETED/CANCELLED no WHERE", async () => {
    const { db, wheres } = fakeSelectDb();
    mocks.getDbClient.mockResolvedValue(db);
    await getActiveOrdersByPhone("11999999999");
    const q = render(wheres[0]);
    expect(q.sql).toMatch(/not in/i);
    expect(q.params).toEqual(expect.arrayContaining(["COMPLETED", "CANCELLED"]));
  });
});

describe("pagamento confirmado em pedido cancelado", () => {
  beforeEach(() => vi.clearAllMocks());
  const order = { id: 7, status: "CANCELLED", totalCents: 1000, paymentStatus: "PENDING" };

  it("alerta com o número do pedido quando o PEDIDO está cancelado e deixa o pagamento PAID (estorno registrável)", async () => {
    const { db, wheres } = fakeSelectDb([[order], [{ id: 3, status: "CANCELLED" }]]);
    mocks.getDbClient.mockResolvedValue(db);
    const res = await markOrderPaymentPaidByPublicCode("ABC", "ref-1", db as never);
    expect(res).toMatchObject({ found: true, orderId: 7 });
    expect(mocks.sendOwnerAlert).toHaveBeenCalledTimes(1);
    expect(mocks.sendOwnerAlert.mock.calls[0][1]).toContain("#7");
    expect(render(wheres[2]).params).not.toContain("CANCELLED");
    expect(render(wheres[2]).params).toContain("REFUNDED");
  });

  it("não alerta quando o pedido está ativo, mesmo com o pagamento marcado CANCELLED", async () => {
    const { db } = fakeSelectDb([[{ ...order, status: "PENDING" }], [{ id: 3, status: "CANCELLED" }]]);
    await markOrderPaymentPaidByPublicCode("ABC", "ref-1", db as never);
    expect(mocks.sendOwnerAlert).not.toHaveBeenCalled();
  });

  it("aviso antigo reentregue depois do estorno não alerta de novo", async () => {
    const { db } = fakeSelectDb([[order], [{ id: 3, status: "REFUNDED", providerReference: "ref-1" }]]);
    await markOrderPaymentPaidByPublicCode("ABC", "ref-1", db as never);
    expect(mocks.sendOwnerAlert).not.toHaveBeenCalled();
  });
});

describe("duas cobranças no mesmo pedido", () => {
  beforeEach(() => vi.clearAllMocks());
  const order = { id: 7, status: "PENDING", totalCents: 1000, paymentStatus: "PAID" };
  const paid = { id: 3, status: "PAID", providerReference: "ref-1" };

  it("segundo pagamento aprovado com outra referência alerta o dono e não sobrescreve o primeiro", async () => {
    const { db, wheres } = fakeSelectDb([[order], [paid]]);
    await markOrderPaymentPaidByPublicCode("ABC", "ref-2", db as never);
    expect(mocks.sendOwnerAlert).toHaveBeenCalledTimes(1);
    expect(mocks.sendOwnerAlert.mock.calls[0][0]).toContain("Segundo pagamento");
    expect(mocks.sendOwnerAlert.mock.calls[0][1]).toContain("ref-2");
    expect(wheres).toHaveLength(2); // nenhum UPDATE
  });

  it.each(["REFUNDED", "EXPIRED"] as const)("aviso %s de referência que não é a atual não altera o pedido", async status => {
    const { db, wheres } = fakeSelectDb([[order], [paid]]);
    await markOrderPaymentFailedByPublicCode("ABC", "ref-2", status, db as never);
    expect(wheres).toHaveLength(2); // nenhum UPDATE
  });

  // Baixa feita pela equipe: o pagamento fica PAID sem referência do gateway.
  it.each(["PAID", "REFUNDED"] as const)("pagamento online depois do recebido por fora (%s) alerta o dono e não altera o registro", async status => {
    const { db, wheres } = fakeSelectDb([[order], [{ id: 3, status, providerReference: null }]]);
    await markOrderPaymentPaidByPublicCode("ABC", "ref-2", db as never);
    expect(mocks.sendOwnerAlert).toHaveBeenCalledTimes(1);
    expect(mocks.sendOwnerAlert.mock.calls[0][0]).toContain("Segundo pagamento");
    expect(mocks.sendOwnerAlert.mock.calls[0][1]).toContain("recebido por fora");
    expect(wheres).toHaveLength(2); // nenhum UPDATE
  });

  it("estorno do pagamento online em dobro não estorna o que foi recebido por fora", async () => {
    const { db, wheres } = fakeSelectDb([[order], [{ id: 3, status: "PAID", providerReference: null }]]);
    await markOrderPaymentFailedByPublicCode("ABC", "ref-2", "REFUNDED", db as never);
    expect(wheres).toHaveLength(2); // nenhum UPDATE
  });

  it("primeiro pagamento online de um pedido pendente é registrado sem alerta", async () => {
    const { db, wheres } = fakeSelectDb([[{ ...order, paymentStatus: "PENDING" }], [{ id: 3, status: "PENDING", providerReference: null }]]);
    await markOrderPaymentPaidByPublicCode("ABC", "ref-1", db as never);
    expect(mocks.sendOwnerAlert).not.toHaveBeenCalled();
    expect(wheres).toHaveLength(4); // payments e orders atualizados
  });

  it("baixa manual solta a referência da cobrança e a guarda na auditoria", async () => {
    const sets: Array<[unknown, Record<string, unknown>]> = [];
    const logs: Array<{ details: string }> = [];
    const rows = [[{ id: 7, status: "COMPLETED", archivedAt: null, createdAt: 1 }], [{ id: 3, status: "EXPIRED", method: "PIX", amountCents: 1000, providerReference: "ref-1" }]];
    const tx = {
      select: () => ({ from: () => ({ where: () => ({ limit: () => ({ for: async () => rows.shift() }) }) }) }),
      update: (table: unknown) => ({ set: (values: Record<string, unknown>) => ({ where: async () => { sets.push([table, values]); } }) }),
      insert: () => ({ values: async (value: { details: string }) => { logs.push(value); } }),
    };
    mocks.getDb.mockResolvedValue({ transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) });
    await adminOrdersRouter.createCaller(adminContext).registerPaymentReceived({ orderId: 7 });
    expect(sets.find(([table]) => table === payments)![1]).toMatchObject({ status: "PAID", providerReference: null });
    expect(JSON.parse(logs[0].details)).toMatchObject({ providerReference: "ref-1" });
  });

  it("estorno da referência atual continua sendo aplicado", async () => {
    const { db, wheres } = fakeSelectDb([[order], [paid]]);
    await markOrderPaymentFailedByPublicCode("ABC", "ref-1", "REFUNDED", db as never);
    expect(wheres).toHaveLength(3);
  });
});
