import { beforeEach, describe, expect, it, vi } from "vitest";

// Plano base das lojas do Tecnocel (dono, 2026-12-19): o valor fica no cadastro da loja; o plano só existe porque a
// assinatura precisa de um. Criado na primeira vez, com preço zero e na próxima posição livre.
const fake = vi.hoisted(() => ({ plans: [] as Array<Record<string, unknown>>, inserts: [] as Array<Record<string, unknown>>, maxPosition: 3 }));

vi.mock("./db/client", () => {
  const db = {
    select: (campos?: Record<string, unknown>) => ({
      from: () => {
        if (campos && "max" in campos) return Promise.resolve([{ max: fake.maxPosition }]);
        return { where: () => ({ limit: () => Promise.resolve(fake.plans.slice(0, 1)) }) };
      },
    }),
    insert: () => ({
      values: (valores: Record<string, unknown>) => {
        fake.inserts.push(valores);
        fake.plans.push({ id: 9, ...valores });
        return Promise.resolve([{ insertId: 9 }]);
      },
    }),
  };
  return { getDb: async () => db, cached: (_t: number, fn: () => unknown) => fn, PLANS_CACHE_TTL_MS: 1 };
});

import { ensureTecnocelBasePlan, TECNOCEL_BASE_PLAN_KEY } from "./db/plans";

beforeEach(() => {
  fake.plans = [];
  fake.inserts = [];
});

describe("plano base do Tecnocel", () => {
  it("sem plano: cria um só, do Tecnocel, com preço zero e na posição seguinte à maior", async () => {
    const plano = await ensureTecnocelBasePlan();
    expect(fake.inserts).toHaveLength(1);
    expect(fake.inserts[0]).toMatchObject({ key: TECNOCEL_BASE_PLAN_KEY, systemKey: "tecnocel", priceCents: 0, position: 4, active: true });
    expect(plano).toMatchObject({ key: "tecnocel", systemKey: "tecnocel" });
  });

  it("com o plano já criado: devolve o mesmo e não grava nada", async () => {
    fake.plans = [{ id: 5, key: "tecnocel", systemKey: "tecnocel", priceCents: 0 }];
    await expect(ensureTecnocelBasePlan()).resolves.toMatchObject({ id: 5 });
    expect(fake.inserts).toHaveLength(0);
  });
});
