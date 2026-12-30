import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Roda o scripts/seed.ts de verdade num banco descartável (precisa poder criar banco). */
const run = promisify(execFile);
const database = `seed_${process.pid}_${Date.now()}`;

describe.skipIf(!process.env.DATABASE_URL)("seed: administrador inicial", () => {
  let connection: mysql.Connection;
  const url = () => {
    const value = new URL(process.env.DATABASE_URL!);
    value.pathname = `/${database}`;
    return value.toString();
  };
  const seed = (extra: Record<string, string> = {}) =>
    run(resolve("node_modules/.bin/tsx"), ["scripts/seed.ts"], {
      env: { PATH: process.env.PATH, NODE_ENV: "production", DATABASE_URL: url(), PRIMARY_ADMIN_OPEN_ID: "admin-principal", BOOTSTRAP_ADMIN_NAME: "Dono", BOOTSTRAP_ADMIN_USERNAME: "dono", BOOTSTRAP_ADMIN_PASSWORD: "uma-senha-propria-123", ...extra },
    });
  const rows = async (sql: string) => (await connection.query(sql))[0] as Record<string, unknown>[];
  const admins = () => rows(`SELECT c.username, u.openId FROM ${database}.restaurant_staff_credentials c JOIN ${database}.users u ON u.id = c.userId WHERE u.role = 'admin'`);
  const clearAccounts = async () => {
    await connection.query(`DELETE FROM ${database}.restaurant_staff_credentials`);
    await connection.query(`DELETE FROM ${database}.users`);
  };

  beforeAll(async () => {
    connection = await mysql.createConnection(process.env.DATABASE_URL!);
    await connection.query(`CREATE DATABASE ${database}`);
    const db = drizzle({ connection: { uri: url() } });
    await migrate(db, { migrationsFolder: resolve("drizzle") });
    await db.$client.promise().end();
  }, 120_000);

  afterAll(async () => {
    await connection?.query(`DROP DATABASE IF EXISTS ${database}`);
    await connection?.end();
  });

  it("recusa a senha de exemplo em produção, sem gravar nada", async () => {
    await expect(seed({ BOOTSTRAP_ADMIN_PASSWORD: "troque-por-uma-senha-forte" })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("senha de exemplo") });
    expect(await admins()).toEqual([]);
    expect(await rows(`SELECT id FROM ${database}.restaurant_settings`)).toEqual([]);
  }, 60_000);

  it("instalação nova: cria o administrador principal com o openId configurado", async () => {
    await seed();
    expect(await admins()).toEqual([{ username: "dono", openId: "admin-principal" }]);
  }, 60_000);

  it("cria o administrador mesmo com as configurações já gravadas", async () => {
    await clearAccounts();
    await seed();
    expect(await admins()).toEqual([{ username: "dono", openId: "admin-principal" }]);
    expect(await rows(`SELECT id FROM ${database}.restaurant_settings`)).toHaveLength(1);
  }, 60_000);

  it("instalação existente continua subindo, mesmo com a senha de exemplo no .env", async () => {
    await connection.query(`UPDATE ${database}.users SET openId = 'restaurant_admin_antigo'`);
    await seed({ BOOTSTRAP_ADMIN_PASSWORD: "troque-por-uma-senha-forte" });
    // A conta antiga passa a ser reconhecida como principal; nada é duplicado.
    expect(await admins()).toEqual([{ username: "dono", openId: "admin-principal" }]);
  }, 60_000);

  const UNMARKED = "Nenhuma conta marcada como administrador principal";

  it("marca o administrador principal só com o usuário e o openId, sem nome nem senha", async () => {
    await connection.query(`UPDATE ${database}.users SET openId = 'restaurant_admin_antigo'`);
    const result = await seed({ BOOTSTRAP_ADMIN_NAME: "", BOOTSTRAP_ADMIN_PASSWORD: "" });
    expect(await admins()).toEqual([{ username: "dono", openId: "admin-principal" }]);
    expect(result.stderr).not.toContain(UNMARKED);
  }, 60_000);

  it("não marca conta pausada e avisa no log", async () => {
    await connection.query(`UPDATE ${database}.users SET openId = 'restaurant_admin_antigo'`);
    await connection.query(`UPDATE ${database}.restaurant_staff_credentials SET active = 0`);
    const result = await seed();
    expect(await admins()).toEqual([{ username: "dono", openId: "restaurant_admin_antigo" }]);
    expect(result.stderr).toContain(UNMARKED);
    await connection.query(`UPDATE ${database}.restaurant_staff_credentials SET active = 1`);
  }, 60_000);

  it("avisa quando o usuário do .env não é de nenhum administrador", async () => {
    const result = await seed({ BOOTSTRAP_ADMIN_USERNAME: "ninguem" });
    expect(result.stderr).toContain(UNMARKED);
    expect(await admins()).toEqual([{ username: "dono", openId: "restaurant_admin_antigo" }]);
    await seed();
  }, 60_000);

  it("não recria a conta do .env quando já existe outro administrador", async () => {
    await seed({ BOOTSTRAP_ADMIN_USERNAME: "outro", PRIMARY_ADMIN_OPEN_ID: "" });
    expect((await admins()).map(row => row.username)).toEqual(["dono"]);
  }, 60_000);
});
