#!/usr/bin/env node
// Restaura um backup APAGANDO e recriando o banco do DATABASE_URL. Pare o app
// antes (pedido gravado durante o restore se perde ou quebra a restauração).
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, mkdir, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createDecipheriv, scrypt as scryptCallback } from "node:crypto";
import { parse } from "node:url";
import { join, relative, sep } from "node:path";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import mysql from "mysql2/promise";

const execFileAsync = promisify(execFile);
const scrypt = promisify(scryptCallback);

const databaseUrl = process.env.DATABASE_URL;
const USAGE = "Uso: node scripts/restore-db.mjs backups/arquivo.tar.gz[.enc] --confirmar=NOME_DO_BANCO";
const args = process.argv.slice(2);
const input = args.find(arg => !arg.startsWith("--"));
const confirmed = args.find(arg => arg.startsWith("--confirmar="))?.slice("--confirmar=".length);
if (!databaseUrl) throw new Error("DATABASE_URL é obrigatória");
if (!input) throw new Error(USAGE);
await access(input);
const parsed = parse(databaseUrl);
if (!parsed.hostname || !parsed.pathname) throw new Error("DATABASE_URL inválida");
const database = decodeURIComponent(parsed.pathname.slice(1));
if (!database || ["mysql", "information_schema", "performance_schema", "sys"].includes(database.toLowerCase())) throw new Error("DATABASE_URL precisa apontar para o banco do sistema.");
if (confirmed !== database) {
  console.error(`[restore] O banco "${database}" será APAGADO e recriado a partir do backup. Pare o app antes e, para confirmar, rode de novo com --confirmar=${database}\n${USAGE}`);
  process.exit(1);
}
const username = decodeURIComponent(parsed.auth?.split(":")[0] ?? "");
const password = decodeURIComponent(parsed.auth?.split(":").slice(1).join(":") ?? "");

// Dumps antigos (feitos com `--databases`) trazem CREATE DATABASE/USE do banco de
// origem. Essas linhas são descartadas para nada ser gravado em outro banco. Os
// dados não começam linha com esses comandos: o mysqldump escapa quebras de linha.
const DATABASE_STATEMENT = /^\s*(\/\*!\d*\s*)?(use\s+(`[^`]*`|[\w$]+)\s*(\*\/)?\s*(;|$)|(create|drop|alter)\s+(database|schema)\b)/i;

// latin1 lê e devolve os mesmos bytes: o conteúdo do dump não é alterado.
async function* withoutDatabaseStatements(file) {
  let rest = "";
  for await (const chunk of createReadStream(file, { encoding: "latin1" })) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop();
    const kept = lines.filter(line => !DATABASE_STATEMENT.test(line));
    if (kept.length) yield Buffer.from(`${kept.join("\n")}\n`, "latin1");
  }
  if (rest && !DATABASE_STATEMENT.test(rest)) yield Buffer.from(rest, "latin1");
}

// O mysqldump só escreve essa linha quando termina: sem ela o arquivo está
// incompleto, e o banco atual não pode ser apagado para colocar metade dele.
async function assertCompleteDump(file) {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const tail = Buffer.alloc(Math.min(size, 4096));
    await handle.read(tail, 0, tail.length, size - tail.length);
    if (!tail.includes("-- Dump completed")) throw new Error("Dump incompleto ou inválido (sem a linha final do mysqldump). Nada foi alterado.");
  } finally {
    await handle.close();
  }
}

async function recreateDatabase() {
  const connection = await mysql.createConnection({ host: parsed.hostname, port: Number(parsed.port ?? "3306"), user: username, password, allowPublicKeyRetrieval: new URLSearchParams(parsed.query ?? "").get("allowPublicKeyRetrieval") === "true" });
  try {
    const [rows] = await connection.query("SELECT DEFAULT_CHARACTER_SET_NAME AS charset, DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [database]);
    const { charset, collation } = rows[0] ?? { charset: "utf8mb4", collation: "utf8mb4_unicode_ci" };
    await connection.query("DROP DATABASE IF EXISTS ??", [database]);
    await connection.query("CREATE DATABASE ?? CHARACTER SET ? COLLATE ?", [database, charset, collation]);
  } finally {
    await connection.end();
  }
}

const stamp = Date.now();
const workDir = `backups/restore-tmp-${stamp}`;
await mkdir(workDir, { recursive: true });
try {

  // Aceita o formato antigo (.sql puro, pra restaurar backups feitos antes desta
  // mudança) e o novo (.tar.gz ou .tar.gz.enc com banco + storage juntos).
  let dumpFile;
  if (input.endsWith(".sql")) {
    dumpFile = input;
  } else {
    let bundlePath = input;
    if (input.endsWith(".enc")) {
      const encryptionKey = process.env.BACKUP_ENCRYPTION_KEY;
      if (!encryptionKey) throw new Error("Este backup está criptografado — defina BACKUP_ENCRYPTION_KEY antes de restaurar.");
      console.log("[restore] Descriptografando...");
      const raw = await readFile(input);
      const salt = raw.subarray(0, 16);
      const iv = raw.subarray(16, 28);
      const authTag = raw.subarray(raw.length - 16);
      const ciphertext = raw.subarray(28, raw.length - 16);
      const derivedKey = await scrypt(encryptionKey, salt, 32);
      const decipher = createDecipheriv("aes-256-gcm", derivedKey, iv, { authTagLength: 16 });
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      bundlePath = `${workDir}/bundle.tar.gz`;
      await writeFile(bundlePath, decrypted);
    }
    console.log("[restore] Descompactando...");
    await execFileAsync("tar", ["-xzf", bundlePath, "-C", workDir]);
    dumpFile = `${workDir}/database.sql`;
  }

  await assertCompleteDump(dumpFile);
  // Antes de apagar qualquer coisa: sem o cliente mysql não dá para restaurar.
  await execFileAsync("mysql", ["--version"]);

  console.log(`[restore] Recriando o banco "${database}" e restaurando...`);
  await recreateDatabase();
  // --one-database: segunda trava, ignora qualquer comando depois de um USE de outro banco.
  const mysqlArgs = ["--protocol=TCP", `--host=${parsed.hostname}`, `--port=${parsed.port ?? "3306"}`, `--user=${username}`, "--one-database", database];
  const child = spawn("mysql", mysqlArgs, { env: { ...process.env, MYSQL_PWD: password }, stdio: ["pipe", "inherit", "inherit"] });
  const exited = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  // Se o mysql parar no meio, a escrita quebra (EPIPE): o que vale é o código de saída.
  const [code, sent] = await Promise.all([exited, pipeline(Readable.from(withoutDatabaseStatements(dumpFile)), child.stdin).catch(error => error)]);
  if (code !== 0) throw new Error(`mysql encerrou com código ${code} — o banco "${database}" ficou incompleto; corrija o problema e rode o restore de novo.`);
  if (sent) throw sent;
  console.log("[restore] Banco restaurado.");

  // Storage (se o bundle trouxer uma pasta storage/) — reenvia pro S3/MinIO
  // configurado neste ambiente. Se o backup era só .sql (formato antigo) ou
  // não tinha storage configurado na hora do backup, não há nada pra reenviar.
  const storageDir = `${workDir}/storage`;
  const hasStorage = await stat(storageDir).then(() => true).catch(() => false);
  if (hasStorage) {
    const { S3_BUCKET: s3Bucket, S3_ACCESS_KEY_ID: s3AccessKeyId, S3_SECRET_ACCESS_KEY: s3SecretAccessKey, S3_ENDPOINT: s3Endpoint, S3_REGION: s3Region } = process.env;
    if (s3Bucket && s3AccessKeyId && s3SecretAccessKey) {
      console.log("[restore] Reenviando arquivos de storage...");
      const client = new S3Client({ region: s3Region || "us-east-1", endpoint: s3Endpoint || undefined, forcePathStyle: Boolean(s3Endpoint), credentials: { accessKeyId: s3AccessKeyId, secretAccessKey: s3SecretAccessKey } });
      let count = 0;
      async function walk(dir) {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const fullPath = join(dir, entry.name);
          if (entry.isDirectory()) await walk(fullPath);
          else {
            const key = relative(storageDir, fullPath).split(sep).join("/");
            await client.send(new PutObjectCommand({ Bucket: s3Bucket, Key: key, Body: createReadStream(fullPath) }));
            count++;
          }
        }
      }
      await walk(storageDir);
      console.log(`[restore] ${count} arquivo(s) de storage reenviado(s).`);
    } else {
      console.warn("[restore] Backup contém arquivos de storage, mas S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY não estão configurados aqui — arquivos não foram reenviados.");
    }
  }
} finally {
  // Tem dados do restaurante em texto puro: apaga mesmo quando falha.
  await rm(workDir, { recursive: true, force: true });
}
console.log(`[restore] Restauração concluída a partir de ${input}`);
