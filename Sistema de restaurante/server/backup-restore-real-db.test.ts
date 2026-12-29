import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Backup e restore de verdade (mysqldump/mysql/tar) em bancos descartáveis.
 * Precisa de um usuário que possa criar banco.
 */
const run = promisify(execFile);
const suffix = `${process.pid}_${Date.now()}`;
const source = `bkp_origem_${suffix}`;
const target = `bkp_destino_${suffix}`;

describe.skipIf(!process.env.DATABASE_URL)("backup e restore (scripts)", () => {
  const urlFor = (database: string) => {
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${database}`;
    return url.toString();
  };
  // Sem S3/criptografia/alerta herdados do ambiente: nada sai da máquina.
  const script = (name: string, database: string, args: string[], cwd: string) =>
    run(process.execPath, [resolve("scripts", name), ...args], { cwd, env: { PATH: process.env.PATH, DATABASE_URL: urlFor(database) } });
  let connection: mysql.Connection;
  let dir: string;
  const query = async (sql: string) => (await connection.query(sql))[0] as Record<string, unknown>[];
  const dumpOf = async (bundle: string) => {
    await run("tar", ["-xzf", bundle, "-C", dir, "./database.sql"]);
    return readFile(join(dir, "database.sql"), "utf8");
  };

  beforeAll(async () => {
    connection = await mysql.createConnection({ uri: process.env.DATABASE_URL!, multipleStatements: true });
    await connection.query(`CREATE DATABASE ${source}; CREATE DATABASE ${target};
      CREATE TABLE ${source}.pratos (id int primary key, nome varchar(100)) DEFAULT CHARSET=utf8mb4;
      INSERT INTO ${source}.pratos VALUES (1, 'Baião de dois'), (2, 'linha\\nUSE outro_banco;')`);
    dir = await mkdtemp(join(tmpdir(), "backup-teste-"));
    await script("backup-db.mjs", source, ["backups/origem.tar.gz"], dir);
  }, 60_000);

  afterAll(async () => {
    await connection?.query(`DROP DATABASE IF EXISTS ${source}; DROP DATABASE IF EXISTS ${target}`);
    await connection?.end();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("o dump não traz CREATE DATABASE nem USE", async () => {
    const dump = await dumpOf(join(dir, "backups/origem.tar.gz"));
    expect(dump).not.toMatch(/^(CREATE DATABASE|USE )/m);
  });

  it("sem --confirmar com o nome do banco, não altera nada", async () => {
    await connection.query(`CREATE TABLE ${target}.fica (id int)`);
    await expect(script("restore-db.mjs", target, ["backups/origem.tar.gz"], dir)).rejects.toMatchObject({ code: 1 });
    await expect(script("restore-db.mjs", target, ["backups/origem.tar.gz", `--confirmar=${source}`], dir)).rejects.toMatchObject({ code: 1 });
    expect(await query(`SHOW TABLES FROM ${target}`)).toHaveLength(1);
  });

  it("recria o banco limpo e restaura só no banco do DATABASE_URL", async () => {
    await script("restore-db.mjs", target, ["backups/origem.tar.gz", `--confirmar=${target}`], dir);
    expect(await query(`SHOW TABLES FROM ${target}`)).toEqual([{ [`Tables_in_${target}`]: "pratos" }]);
    expect(await query(`SELECT nome FROM ${target}.pratos ORDER BY id`)).toEqual([{ nome: "Baião de dois" }, { nome: "linha\nUSE outro_banco;" }]);
    expect((await readdir(join(dir, "backups"))).filter(name => name.includes("tmp"))).toEqual([]);
  }, 60_000);

  it("dump antigo com CREATE DATABASE/USE não grava no banco de origem", async () => {
    const old = join(dir, "antigo.sql");
    await run("mysqldump", ["--protocol=TCP", `--host=${new URL(process.env.DATABASE_URL!).hostname}`, `--port=${new URL(process.env.DATABASE_URL!).port || "3306"}`, `--user=${new URL(process.env.DATABASE_URL!).username}`, `--result-file=${old}`, "--databases", source], { env: { ...process.env, MYSQL_PWD: decodeURIComponent(new URL(process.env.DATABASE_URL!).password) } });
    expect(await readFile(old, "utf8")).toMatch(/^USE `/m);
    await connection.query(`INSERT INTO ${source}.pratos VALUES (3, 'vendido depois do backup')`);
    await script("restore-db.mjs", target, [old, `--confirmar=${target}`], dir);
    expect(await query(`SELECT id FROM ${source}.pratos`)).toHaveLength(3);
    expect(await query(`SELECT id FROM ${target}.pratos`)).toHaveLength(2);
  }, 60_000);

  it("dump incompleto é recusado antes de apagar o banco", async () => {
    const broken = join(dir, "cortado.sql");
    await writeFile(broken, "CREATE TABLE metade (id int);\n");
    await expect(script("restore-db.mjs", target, [broken, `--confirmar=${target}`], dir)).rejects.toMatchObject({ stderr: expect.stringContaining("Dump incompleto") });
    expect(await query(`SELECT id FROM ${target}.pratos`)).toHaveLength(2);
  });
});
