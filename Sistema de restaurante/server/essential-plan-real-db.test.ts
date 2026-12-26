import { inArray, like } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { restaurantStaffCredentials, users } from "../drizzle/schema";

/** Limite por perfil do Essencial contra um MySQL de verdade. Só roda com DATABASE_URL (banco descartável). */
const plan = vi.hoisted(() => ({ planKey: "basico", planName: "Essencial", features: ["orders_panel"], lockedFeatures: {}, limits: {} as Record<string, number | null> }));
vi.mock("./_core/license", async original => {
  const actual = await original<typeof import("./_core/license")>();
  return { ...actual, getLicenseSnapshot: async () => ({ ...(await actual.getLicenseSnapshot()), ...plan }) };
});

import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { getLocalUsageCounts } from "./db/license";
import { appRouter } from "./routers";

describe.skipIf(!process.env.DATABASE_URL)("contas no Essencial (banco real)", () => {
  const tag = `ess${Date.now()}`;
  const api = appRouter.createCaller({ user: { id: 1, openId: "dono", role: "admin", name: "Dono" }, supportSession: null, req: { ip: "203.0.113.78", protocol: "https", headers: {} }, res: {} } as unknown as TrpcContext);
  const create = (suffix: string, role: "admin" | "staff") => api.team.create({ name: `Teste ${suffix}`, username: `${tag}${suffix}`, password: "Senha-de-teste-1", role });
  const mine = async () => (await getDb())!.select().from(restaurantStaffCredentials).where(like(restaurantStaffCredentials.username, `${tag}%`));

  afterAll(async () => {
    const db = (await getDb())!; const rows = await mine();
    await db.delete(restaurantStaffCredentials).where(like(restaurantStaffCredentials.username, `${tag}%`));
    if (rows.length) await db.delete(users).where(inArray(users.id, rows.map(row => row.userId)));
  });

  it("duas criações de atendente ao mesmo tempo: só uma passa; a conta pausada só volta se couber", async () => {
    // Num banco vazio a primeira conta vira o administrador principal, que não pode ser pausado: ele existe antes de
    // qualquer atendente, como numa loja de verdade.
    plan.limits = {};
    await create("dono", "admin");
    // O banco pode já ter contas: os tetos são contados a partir do que existe.
    const before = await getLocalUsageCounts();
    plan.limits = { users: before.users + 2, users_admin: before.users_admin + 1, users_staff: before.users_staff + 1, tables: 0 };

    const results = await Promise.allSettled([create("a", "staff"), create("b", "staff")]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "FORBIDDEN" } });

    await create("c", "admin");
    await expect(create("d", "admin")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await getLocalUsageCounts()).toMatchObject({ users: before.users + 2, users_admin: before.users_admin + 1, users_staff: before.users_staff + 1 });

    const first = (await mine()).find(row => /[ab]$/.test(row.username))!;
    await api.team.setActive({ accountId: first.id, active: false });
    await create("e", "staff");
    await expect(api.team.setActive({ accountId: first.id, active: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await mine()).toHaveLength(4); // nada foi apagado
  });
});
