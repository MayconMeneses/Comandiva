import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { restaurantStaffCredentials, users } from "../drizzle/schema";
import { ENV } from "./_core/env";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db/client";
import { authenticateRestaurantAccount, createRestaurantAccessAccount } from "./db/users";
import { teamRouter } from "./routers/team";

/** Outro admin não troca a senha do administrador principal (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("proteção da conta do administrador principal", () => {
  const suffix = String(Date.now()).slice(-8);
  const originalPrimary = ENV.primaryAdminOpenId;
  let owner: { id: number; userId: number; username: string };
  let other: { id: number; userId: number; username: string };

  const caller = (userId: number) => teamRouter.createCaller({ user: { id: userId, openId: `ctx-${userId}`, name: "Admin", role: "admin" }, req: { ip: "203.0.113.150", headers: {} }, res: {} } as unknown as TrpcContext);

  beforeAll(async () => {
    owner = await createRestaurantAccessAccount({ name: "Dono", username: `dono.${suffix}`, password: "senha-do-dono", role: "admin" });
    other = await createRestaurantAccessAccount({ name: "Outro", username: `outro.${suffix}`, password: "senha-do-outro", role: "admin" });
    const [row] = await (await getDb())!.select({ openId: users.openId }).from(users).where(eq(users.id, owner.userId));
    ENV.primaryAdminOpenId = row!.openId;
  });

  afterAll(async () => {
    ENV.primaryAdminOpenId = originalPrimary;
    const db = (await getDb())!;
    await db.delete(restaurantStaffCredentials).where(inArray(restaurantStaffCredentials.id, [owner.id, other.id]));
    await db.delete(users).where(inArray(users.id, [owner.userId, other.userId]));
  });

  it("outro admin não troca a senha do principal", async () => {
    await expect(caller(other.userId).update({ accountId: owner.id, name: "Dono", password: "senha-invasora" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await authenticateRestaurantAccount(owner.username, "senha-invasora")).toBeUndefined();
    expect(await authenticateRestaurantAccount(owner.username, "senha-do-dono")).toBeTruthy();
  });

  it("o próprio principal troca a senha, e o principal troca a de outro admin", async () => {
    await caller(owner.userId).update({ accountId: owner.id, name: "Dono", password: "senha-nova-dono" });
    expect(await authenticateRestaurantAccount(owner.username, "senha-nova-dono")).toBeTruthy();
    await caller(owner.userId).update({ accountId: other.id, name: "Outro", password: "senha-nova-outro" });
    expect(await authenticateRestaurantAccount(other.username, "senha-nova-outro")).toBeTruthy();
  });
});
