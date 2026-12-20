import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Fase 5 do plano MASTER_LOJAS (D-84 e D-86 do Tecnocel): teste de 7 dias no cadastro da loja, valor por loja sem a
 * promoção de lançamento, checkout abandonado no teste não bloqueia a loja, pagamento do plano único e o resumo da
 * mensalidade. Em cada caso o Comandiva continua como era.
 */
const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  createSubscriptionPreapproval: vi.fn(),
  updateSubscriptionPreapproval: vi.fn(),
  applyGatewayPreapprovalAction: vi.fn(),
  getPlanByKey: vi.fn(),
  token: "TEST-token",
}));

vi.mock("./db/client", () => ({ getDb: mocks.getDb, cached: (_ttlMs: number, fn: () => unknown) => fn, PLANS_CACHE_TTL_MS: 30_000 }));
vi.mock("./_core/apiKey", () => ({ generateApiKey: () => ({ apiKey: "rk_live_test", apiKeyHash: "hash", apiKeyPrefix: "rk_live_te" }), hashApiKey: (key: string) => `hashed:${key}` }));
vi.mock("./db/plans", async importOriginal => ({ ...(await importOriginal<typeof import("./db/plans")>()), getPlanByKey: mocks.getPlanByKey }));
vi.mock("./_core/mercadoPagoBilling", async importOriginal => ({
  ...(await importOriginal<typeof import("./_core/mercadoPagoBilling")>()),
  createSubscriptionPreapproval: mocks.createSubscriptionPreapproval,
  updateSubscriptionPreapproval: mocks.updateSubscriptionPreapproval,
}));
vi.mock("./db/preapprovalGateway", () => ({ applyGatewayPreapprovalAction: mocks.applyGatewayPreapprovalAction }));
vi.mock("./_core/env", () => ({ ENV: { get mercadoPagoAccessToken() { return mocks.token; }, internalDemoRestaurantIds: [] }, commercialHomeUrl: "https://exemplo.test" }));

import { features, planFeatures, planLimits, plans, restaurants, subscriptionEvents, subscriptions } from "../drizzle/schema";
import { chargedPriceCents, isAccessBlocked } from "./db/clientBilling";
import { setMonthlyPrice } from "./db/monthlyPrice";
import { createRestaurantWithSubscription } from "./db/restaurants";
import { applyPreapprovalStatus, startOrChangePlan } from "./db/subscriptions";
import { tecnocelBillingSummary } from "./db/tecnocelBilling";
import { buildAuthorizationBackUrl } from "./routers/masterPanel/billing";
import { parseReais } from "../shared/reais";

const DAY = 24 * 60 * 60 * 1000;
const PLAN_TECNOCEL = { id: 9, key: "tecnocel_mensal", name: "Tecnocel", priceCents: 9900, position: 1, systemKey: "tecnocel" };
const PLAN_COMANDIVA = { id: 1, key: "essencial", name: "Essencial", priceCents: 14990, position: 1, systemKey: "comandiva" };

type Row = Record<string, unknown>;

/** Banco de mentira: assinatura + plano pelo join, o resto por tabela. Guarda o que foi gravado. */
function stub(opts: { subscription?: Row; plan?: Row; restaurant?: Row }) {
  let sub = opts.subscription ? { ...opts.subscription } : undefined;
  const updates: Array<{ table: unknown; values: Row }> = [];
  const inserts: Array<{ table: unknown; values: Row }> = [];
  const rows = (table: unknown, join: boolean): unknown[] => {
    if (join) return sub ? [{ subscription: sub, plan: opts.plan }] : [];
    if (table === subscriptions) return sub ? [sub] : [];
    if (table === plans) return opts.plan ? [opts.plan] : [];
    if (table === restaurants) return opts.restaurant ? [opts.restaurant] : [];
    if (table === features || table === planFeatures || table === planLimits || table === subscriptionEvents) return [];
    return [];
  };
  const db = {
    select(fields?: unknown) {
      const join = Boolean(fields && typeof fields === "object" && "subscription" in (fields as object));
      return {
        from(table: unknown) {
          const chain = {
            innerJoin: () => chain,
            where: () => chain,
            orderBy: () => chain,
            limit: async () => rows(table, join),
            then: (resolve: (v: unknown[]) => void, reject?: (e: unknown) => void) => Promise.resolve(rows(table, join)).then(resolve, reject),
          };
          return chain;
        },
      };
    },
    update(table: unknown) {
      return {
        set: (values: Row) => ({
          where: async () => {
            updates.push({ table, values });
            if (table === subscriptions && sub) sub = { ...sub, ...values };
          },
        }),
      };
    },
    insert(table: unknown) {
      return {
        values: async (values: Row) => {
          inserts.push({ table, values });
          return [{ insertId: table === restaurants ? 100 : 200 }];
        },
      };
    },
  };
  mocks.getDb.mockResolvedValue(db);
  return { updates, inserts, current: () => sub };
}

function subscription(extra: Row = {}): Row {
  const now = Date.now();
  return {
    id: 50, restaurantId: 7, planId: PLAN_TECNOCEL.id, status: "trial", startedAt: now, currentPeriodStart: now,
    currentPeriodEnd: now + 5 * DAY, pastDueSince: null, gateway: "MANUAL", gatewaySubscriptionId: null, scheduledPlanId: null,
    promoDiscountCyclesRemaining: null, ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.token = "TEST-token";
});

describe("isAccessBlocked", () => {
  it.each([
    ["trial", false, false], ["active", false, false], ["past_due", false, false], ["cancel_at_period_end", false, false],
    ["ended", false, true], ["canceled", false, true], ["suspended", false, true], ["payment_pending", false, true], ["past_due", true, true],
  ] as const)("%s (atraso vencido: %s) -> bloqueada %s", (status, pastDueBlocked, esperado) => {
    expect(isAccessBlocked({ status, pastDueBlocked })).toBe(esperado);
  });

  it.each(["ended", "canceled", "suspended", "payment_pending", "past_due"] as const)("sem cobrança (valor zero): %s não bloqueia", status => {
    expect(isAccessBlocked({ status, pastDueBlocked: true, freeOfCharge: true })).toBe(false);
  });
});

describe("cadastro: teste de 7 dias e promoção", () => {
  it("loja do Tecnocel: teste conta desde o cadastro e não ganha a promoção de lançamento", async () => {
    mocks.getPlanByKey.mockResolvedValue(PLAN_TECNOCEL);
    const { inserts } = stub({});
    const antes = Date.now();
    await createRestaurantWithSubscription({ name: "Loja", planKey: PLAN_TECNOCEL.key, systemKey: "tecnocel", trialStartsNow: true });
    const loja = inserts.find(i => i.table === restaurants)!.values;
    const assinatura = inserts.find(i => i.table === subscriptions)!.values;
    expect(loja.promoEligible).toBe(false);
    expect(assinatura.status).toBe("trial");
    expect(Number(assinatura.currentPeriodEnd) - Number(assinatura.currentPeriodStart)).toBe(7 * DAY);
    expect(Number(assinatura.currentPeriodStart)).toBeGreaterThanOrEqual(antes);
  });

  it("Comandiva continua igual: período zerado até a entrega e promoção de lançamento", async () => {
    mocks.getPlanByKey.mockResolvedValue(PLAN_COMANDIVA);
    const { inserts } = stub({});
    await createRestaurantWithSubscription({ name: "Restaurante", planKey: PLAN_COMANDIVA.key });
    const restaurante = inserts.find(i => i.table === restaurants)!.values;
    const assinatura = inserts.find(i => i.table === subscriptions)!.values;
    expect(restaurante.promoEligible).toBe(true);
    expect(assinatura.currentPeriodEnd).toBe(assinatura.currentPeriodStart);
  });
});

describe("valor por loja", () => {
  it("usa a mensalidade própria quando preenchida e o preço do plano sem ela", async () => {
    stub({ restaurant: { monthlyPriceCents: 15900 } });
    await expect(chargedPriceCents(7, 9900)).resolves.toBe(15900);
    stub({ restaurant: { monthlyPriceCents: null } });
    await expect(chargedPriceCents(7, 9900)).resolves.toBe(9900);
  });

  it("checkout da loja em teste: plano único vira pagamento, com o valor próprio e sem desconto", async () => {
    mocks.getPlanByKey.mockResolvedValue(PLAN_TECNOCEL);
    mocks.createSubscriptionPreapproval.mockResolvedValue({ id: "pre_1", initPoint: "https://mp.exemplo/checkout", status: "pending" });
    const { current } = stub({ subscription: subscription(), plan: PLAN_TECNOCEL, restaurant: { promoEligible: false, monthlyPriceCents: 15900 } });
    const r = await startOrChangePlan({ restaurantId: 7, planKey: PLAN_TECNOCEL.key, payerEmail: "dono@exemplo.test", backUrl: "https://loja.exemplo/mensalidade", actor: "restaurant:7" });
    expect(r).toEqual({ checkoutUrl: "https://mp.exemplo/checkout" });
    expect(mocks.createSubscriptionPreapproval).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 15900, externalReference: "restaurant:7" }));
    expect(current()?.gatewaySubscriptionId).toBe("pre_1");
    expect(current()?.status).toBe("trial");
  });

  it("loja já em dia escolhendo o mesmo plano: nada muda e não abre outro checkout", async () => {
    mocks.getPlanByKey.mockResolvedValue(PLAN_TECNOCEL);
    stub({ subscription: subscription({ status: "active", gatewaySubscriptionId: "pre_1" }), plan: PLAN_TECNOCEL, restaurant: {} });
    await expect(startOrChangePlan({ restaurantId: 7, planKey: PLAN_TECNOCEL.key, payerEmail: "d@exemplo.test", backUrl: "https://loja.exemplo/m", actor: "a" })).resolves.toEqual({ applied: true });
    expect(mocks.createSubscriptionPreapproval).not.toHaveBeenCalled();
  });

  it("Comandiva escolhendo o plano atual no teste continua sem checkout", async () => {
    mocks.getPlanByKey.mockResolvedValue(PLAN_COMANDIVA);
    stub({ subscription: subscription({ planId: PLAN_COMANDIVA.id }), plan: PLAN_COMANDIVA, restaurant: {} });
    await expect(startOrChangePlan({ restaurantId: 7, planKey: PLAN_COMANDIVA.key, payerEmail: "d@exemplo.test", backUrl: "https://r.exemplo/admin/plano", actor: "a" })).resolves.toEqual({ applied: true });
    expect(mocks.createSubscriptionPreapproval).not.toHaveBeenCalled();
  });

  it("mudar o valor com cobrança ativa troca antes no Mercado Pago; sem Mercado Pago configurado, nada muda", async () => {
    const { updates } = stub({ subscription: subscription({ status: "active", gatewaySubscriptionId: "pre_1" }), plan: PLAN_TECNOCEL, restaurant: { monthlyPriceCents: null } });
    await expect(setMonthlyPrice(7, 17900)).resolves.toEqual({ before: null, gatewayUpdated: true, gatewayCancelled: false, graceEndsAt: null });
    expect(mocks.updateSubscriptionPreapproval).toHaveBeenCalledWith(expect.objectContaining({ preapprovalId: "pre_1", amountCents: 17900 }));
    expect(updates.find(u => u.table === restaurants)?.values.monthlyPriceCents).toBe(17900);

    mocks.token = "";
    const segundo = stub({ subscription: subscription({ status: "active", gatewaySubscriptionId: "pre_1" }), plan: PLAN_TECNOCEL, restaurant: { monthlyPriceCents: 17900 } });
    await expect(setMonthlyPrice(7, 19900)).rejects.toThrow(/não foi mudado/);
    expect(segundo.updates.find(u => u.table === restaurants)).toBeUndefined();
  });

  it("sem cobrança ativa o valor só é gravado (vale no próximo checkout)", async () => {
    const { updates } = stub({ subscription: subscription(), plan: PLAN_TECNOCEL, restaurant: { monthlyPriceCents: 15900 } });
    await expect(setMonthlyPrice(7, null)).resolves.toEqual({ before: 15900, gatewayUpdated: false, gatewayCancelled: false, graceEndsAt: null });
    expect(mocks.updateSubscriptionPreapproval).not.toHaveBeenCalled();
    expect(updates.find(u => u.table === restaurants)?.values.monthlyPriceCents).toBeNull();
  });

  it("plano base sem preço: não volta ao plano, o valor da loja é obrigatório", async () => {
    const { updates } = stub({ subscription: subscription(), plan: { ...PLAN_TECNOCEL, priceCents: 0 }, restaurant: { monthlyPriceCents: 15900 } });
    await expect(setMonthlyPrice(7, null)).rejects.toThrow(/informe o valor/);
    expect(updates.find(u => u.table === restaurants)).toBeUndefined();
  });
});

describe("checkout abandonado no teste", () => {
  it("loja do Tecnocel em teste continua em teste quando o Mercado Pago avisa pendente", async () => {
    const { current } = stub({ subscription: subscription({ gateway: "MERCADO_PAGO", gatewaySubscriptionId: "pre_1", scheduledPlanId: PLAN_TECNOCEL.id }), plan: PLAN_TECNOCEL });
    await expect(applyPreapprovalStatus({ preapprovalId: "pre_1", mpStatus: "pending" })).resolves.toEqual({ found: true, applied: false });
    expect(current()?.status).toBe("trial");
  });

  it("Comandiva em teste segue indo para pagamento pendente", async () => {
    const { current } = stub({ subscription: subscription({ planId: PLAN_COMANDIVA.id, gateway: "MERCADO_PAGO", gatewaySubscriptionId: "pre_1", scheduledPlanId: PLAN_COMANDIVA.id }), plan: PLAN_COMANDIVA });
    await applyPreapprovalStatus({ preapprovalId: "pre_1", mpStatus: "pending" });
    expect(current()?.status).toBe("payment_pending");
  });

  it("a autorização do Mercado Pago ativa a loja que estava em teste", async () => {
    const { current } = stub({ subscription: subscription({ gateway: "MERCADO_PAGO", gatewaySubscriptionId: "pre_1", scheduledPlanId: PLAN_TECNOCEL.id }), plan: PLAN_TECNOCEL });
    await applyPreapprovalStatus({ preapprovalId: "pre_1", mpStatus: "authorized" });
    expect(current()?.status).toBe("active");
  });
});

describe("resumo da mensalidade do Tecnocel", () => {
  it("em teste: não bloqueada, com o valor próprio e o fim do teste", async () => {
    const sub = subscription();
    stub({ subscription: sub, plan: PLAN_TECNOCEL, restaurant: { monthlyPriceCents: 15900 } });
    await expect(tecnocelBillingSummary(7)).resolves.toEqual({
      status: "trial", blocked: false, amountCents: 15900, planKey: PLAN_TECNOCEL.key, planName: "Tecnocel",
      currentPeriodEnd: sub.currentPeriodEnd, pastDueSince: null, graceEndsAt: null, autoBilling: false,
    });
  });

  it("em atraso dentro do prazo: aviso com a data do bloqueio, ainda sem bloquear", async () => {
    const desde = Date.now() - 2 * DAY;
    stub({ subscription: subscription({ status: "past_due", pastDueSince: desde, gatewaySubscriptionId: "pre_1" }), plan: PLAN_TECNOCEL, restaurant: {} });
    const r = await tecnocelBillingSummary(7);
    expect(r).toMatchObject({ status: "past_due", blocked: false, pastDueSince: desde, graceEndsAt: desde + 5 * DAY, amountCents: 9900 });
  });

  it("teste vencido: bloqueada", async () => {
    stub({ subscription: subscription({ status: "ended", currentPeriodEnd: Date.now() - DAY }), plan: PLAN_TECNOCEL, restaurant: {} });
    await expect(tecnocelBillingSummary(7)).resolves.toMatchObject({ status: "ended", blocked: true });
  });
});

describe("retorno e valor digitado", () => {
  it("o Mercado Pago devolve a loja do Tecnocel para Sua mensalidade e o restaurante para Meu plano", () => {
    expect(buildAuthorizationBackUrl("https://loja.exemplo.com/", "tecnocel")).toBe("https://loja.exemplo.com/mensalidade");
    expect(buildAuthorizationBackUrl("https://r.exemplo.com")).toBe("https://r.exemplo.com/admin/plano");
  });

  it.each([["129,90", 12990], ["129.90", 12990], ["1.299,90", 129990], ["R$ 99", 9900], ["99,5", 9950], ["abc", null], ["12,345", null], ["", null]] as const)(
    "%s -> %s centavos",
    (texto, esperado) => expect(parseReais(texto)).toBe(esperado),
  );
});

describe("mensalidade zero (D-88)", () => {
  const PLAN_LOJA = { ...PLAN_TECNOCEL, key: "tecnocel", priceCents: 0 };

  it("pôr zero com cobrança ativa cancela no Mercado Pago, sem mandar valor zero, e solta a autorização", async () => {
    const { updates, current } = stub({ subscription: subscription({ status: "active", gatewaySubscriptionId: "pre_1" }), plan: PLAN_LOJA, restaurant: { monthlyPriceCents: 12990 } });
    await expect(setMonthlyPrice(7, 0)).resolves.toEqual({ before: 12990, gatewayUpdated: false, gatewayCancelled: true, graceEndsAt: null });
    expect(mocks.applyGatewayPreapprovalAction).toHaveBeenCalledWith(expect.objectContaining({ preapprovalId: "pre_1", action: "cancel" }));
    expect(mocks.updateSubscriptionPreapproval).not.toHaveBeenCalled();
    expect(updates.find(u => u.table === restaurants)?.values.monthlyPriceCents).toBe(0);
    expect(current()?.gatewaySubscriptionId).toBeNull();
    expect(current()?.status).toBe("active");
  });

  it("se o Mercado Pago recusar o cancelamento, o valor não muda", async () => {
    mocks.applyGatewayPreapprovalAction.mockRejectedValueOnce(new Error("O Mercado Pago não aceitou"));
    const { updates } = stub({ subscription: subscription({ status: "active", gatewaySubscriptionId: "pre_1" }), plan: PLAN_LOJA, restaurant: { monthlyPriceCents: 12990 } });
    await expect(setMonthlyPrice(7, 0)).rejects.toThrow(/não aceitou/);
    expect(updates.find(u => u.table === restaurants)).toBeUndefined();
  });

  it("pôr zero sem cobrança ativa só grava o valor", async () => {
    const { updates } = stub({ subscription: subscription(), plan: PLAN_LOJA, restaurant: { monthlyPriceCents: 12990 } });
    await expect(setMonthlyPrice(7, 0)).resolves.toMatchObject({ gatewayCancelled: false, graceEndsAt: null });
    expect(mocks.applyGatewayPreapprovalAction).not.toHaveBeenCalled();
    expect(updates.find(u => u.table === subscriptions && "status" in u.values)).toBeUndefined();
  });

  it("sair do zero dá 7 dias para pagar: a loja volta ao teste até o fim do prazo", async () => {
    const { current } = stub({ subscription: subscription({ status: "ended", currentPeriodEnd: Date.now() - 20 * DAY }), plan: PLAN_LOJA, restaurant: { monthlyPriceCents: 0 } });
    const antes = Date.now();
    const r = await setMonthlyPrice(7, 14990);
    expect(r.graceEndsAt).toBeGreaterThanOrEqual(antes + 7 * DAY);
    expect(r.graceEndsAt).toBeLessThanOrEqual(Date.now() + 7 * DAY);
    expect(current()).toMatchObject({ status: "trial", currentPeriodEnd: r.graceEndsAt, pastDueSince: null });
  });

  it("valor acima de zero que não vem do zero não mexe no teste nem no prazo", async () => {
    const sub = subscription({ status: "ended", currentPeriodEnd: Date.now() - DAY });
    const { current } = stub({ subscription: sub, plan: PLAN_LOJA, restaurant: { monthlyPriceCents: 9900 } });
    await expect(setMonthlyPrice(7, 14990)).resolves.toMatchObject({ graceEndsAt: null });
    expect(current()).toMatchObject({ status: "ended", currentPeriodEnd: sub.currentPeriodEnd });
  });

  it("com valor zero não há pagamento: o checkout é recusado sem chamar o Mercado Pago", async () => {
    mocks.getPlanByKey.mockResolvedValue(PLAN_LOJA);
    stub({ subscription: subscription({ status: "ended" }), plan: PLAN_LOJA, restaurant: { monthlyPriceCents: 0 } });
    await expect(startOrChangePlan({ restaurantId: 7, planKey: PLAN_LOJA.key, payerEmail: "d@exemplo.test", backUrl: "https://loja.exemplo/m", actor: "a" })).rejects.toThrow(/sem cobrança/);
    expect(mocks.createSubscriptionPreapproval).not.toHaveBeenCalled();
  });

  it("resumo: teste vencido com valor zero não bloqueia e mostra R$ 0", async () => {
    stub({ subscription: subscription({ status: "ended", currentPeriodEnd: Date.now() - DAY }), plan: PLAN_LOJA, restaurant: { monthlyPriceCents: 0 } });
    await expect(tecnocelBillingSummary(7)).resolves.toMatchObject({ status: "ended", blocked: false, amountCents: 0 });
  });
});
