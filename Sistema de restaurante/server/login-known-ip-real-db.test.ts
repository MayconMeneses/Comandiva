import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { accountAuditLog } from "../drizzle/schema";
import { isKnownLoginIp, rememberLoginIp } from "./db/accountAudit";
import { getDb } from "./db/client";

/** O endereço que já entrou numa conta fica registrado no banco (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("endereços de login conhecidos", () => {
  const username = `login-ip-${Date.now()}`;

  afterAll(async () => {
    await (await getDb())!.delete(accountAuditLog).where(eq(accountAuditLog.actorName, username));
  });

  it("lembra por usuário e endereço, sem repetir o registro", async () => {
    expect(await isKnownLoginIp(username, "192.0.2.7")).toBe(false);
    await rememberLoginIp({ userId: 1, actorName: username, username, ip: "192.0.2.7" });
    await rememberLoginIp({ userId: 1, actorName: username, username, ip: "192.0.2.7" });
    expect(await isKnownLoginIp(username, "192.0.2.7")).toBe(true);
    expect(await isKnownLoginIp(username, "192.0.2.8")).toBe(false);
    expect(await isKnownLoginIp("outra-conta", "192.0.2.7")).toBe(false);
    expect(await (await getDb())!.select().from(accountAuditLog).where(eq(accountAuditLog.actorName, username))).toHaveLength(1);
  });
});
