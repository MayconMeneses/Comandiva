#!/usr/bin/env node
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createCipheriv, randomBytes, scrypt as scryptCallback } from "node:crypto";
import { parse } from "node:url";
import { basename, dirname, join, resolve as resolvePath } from "node:path";
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import nodemailer from "nodemailer";

const execFileAsync = promisify(execFile);
const scrypt = promisify(scryptCallback);

// Retenção: apaga só backups com o nome dos automáticos/padrão (auto-*, backup-*)
// mais velhos que o prazo, na pasta do backup recém-feito — nunca ele mesmo nem
// os `manual-*`. 0 desliga.
async function removeOldBackups(currentFile, days) {
  if (days === 0) return;
  const folder = dirname(currentFile);
  const limit = Date.now() - days * 24 * 60 * 60 * 1000;
  for (const name of await readdir(folder)) {
    if (!/^(auto|backup)-.*\.tar\.gz(\.enc)?$/.test(name)) continue;
    const file = join(folder, name);
    if (resolvePath(file) === resolvePath(currentFile) || (await stat(file)).mtimeMs >= limit) continue;
    await rm(file);
    console.log(`[backup] Backup antigo removido (mais de ${days} dias): ${name}`);
  }
}

// Mesmos canais e variáveis de server/_core/alerts.ts (o script roda sem o TypeScript do servidor).
async function alertFailure(detail) {
  const env = process.env;
  const subject = "[Comandiva] Falha no backup";
  const text = `🔴 CRITICAL\nO backup do restaurante falhou:\n\n${detail}`;
  const post = async (url, body) => {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`envio recusado (status ${response.status})`);
  };
  const channels = [];
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) channels.push(post(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { chat_id: env.TELEGRAM_CHAT_ID, text }));
  if (env.ALERT_WEBHOOK_URL) channels.push(post(env.ALERT_WEBHOOK_URL, { subject, message: text, kind: "backup", severity: "CRITICAL" }));
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD && env.ALERT_EMAIL_TO) {
    const port = Number(env.SMTP_PORT ?? "587");
    const transport = nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }, connectionTimeout: 10_000 });
    channels.push(transport.sendMail({ from: env.SMTP_FROM || "Comandiva <noreply@example.com>", to: env.ALERT_EMAIL_TO, subject, text }));
  }
  if (!channels.length) console.warn("[backup] Nenhum canal de alerta configurado — a falha ficou só no log.");
  for (const result of await Promise.allSettled(channels)) {
    if (result.status === "rejected") console.error("[backup] Não foi possível enviar o alerta:", result.reason?.message);
  }
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const tempRoot = `backups/tmp-${stamp}`;
// Arquivo em construção: só ganha o nome final quando fica inteiro.
let partialPath;

async function backup() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL é obrigatória");
  const parsed = parse(databaseUrl);
  if (!parsed.hostname || !parsed.pathname) throw new Error("DATABASE_URL inválida");
  const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS || "14");
  if (!Number.isInteger(retentionDays) || retentionDays < 0) throw new Error("BACKUP_RETENTION_DAYS deve ser um número inteiro de dias (0 desliga).");

  const workDir = `${tempRoot}/dados`;
  await mkdir(workDir, { recursive: true });

  // 1) Banco de dados. Sem `--databases`: o dump não leva CREATE DATABASE/USE,
  // então o restore grava só no banco que o DATABASE_URL apontar.
  console.log("[backup] Exportando banco de dados...");
  const username = decodeURIComponent(parsed.auth?.split(":")[0] ?? "");
  const password = decodeURIComponent(parsed.auth?.split(":").slice(1).join(":") ?? "");
  const dumpFile = `${workDir}/database.sql`;
  await execFileAsync(
    "mysqldump",
    ["--protocol=TCP", `--host=${parsed.hostname}`, `--port=${parsed.port ?? "3306"}`, `--user=${username}`, "--single-transaction", "--routines", "--triggers", "--events", `--result-file=${dumpFile}`, parsed.pathname.slice(1)],
    { env: { ...process.env, MYSQL_PWD: password } },
  );

  // 2) Storage (imagens no MinIO/S3) — sem isso, perder a VPS também perdia
  // toda foto de produto/evento/comprovante, mesmo com o banco salvo à parte.
  const { s3Bucket, s3AccessKeyId, s3SecretAccessKey, s3Endpoint, s3Region } = {
    s3Bucket: process.env.S3_BUCKET,
    s3AccessKeyId: process.env.S3_ACCESS_KEY_ID,
    s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    s3Endpoint: process.env.S3_ENDPOINT,
    s3Region: process.env.S3_REGION || "us-east-1",
  };
  let storageFileCount = 0;
  if (s3Bucket && s3AccessKeyId && s3SecretAccessKey) {
    console.log("[backup] Baixando arquivos do storage (S3/MinIO)...");
    const client = new S3Client({ region: s3Region, endpoint: s3Endpoint || undefined, forcePathStyle: Boolean(s3Endpoint), credentials: { accessKeyId: s3AccessKeyId, secretAccessKey: s3SecretAccessKey } });
    const storageDir = `${workDir}/storage`;
    let continuationToken;
    try {
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: s3Bucket, ContinuationToken: continuationToken }));
        for (const object of page.Contents ?? []) {
          if (!object.Key) continue;
          const destPath = `${storageDir}/${object.Key}`;
          await mkdir(destPath.slice(0, destPath.lastIndexOf("/")), { recursive: true });
          const got = await client.send(new GetObjectCommand({ Bucket: s3Bucket, Key: object.Key }));
          await pipeline(got.Body, createWriteStream(destPath));
          storageFileCount++;
        }
        continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (continuationToken);
      console.log(`[backup] ${storageFileCount} arquivo(s) de storage baixado(s).`);
    } catch (error) {
      if (error?.Code === "NoSuchBucket" || error?.name === "NoSuchBucket") {
        // Bucket só é criado no primeiro upload de imagem (ver server/storage.ts) — instalação
        // nova sem nenhuma imagem enviada ainda não é uma falha, só não há nada pra baixar.
        console.log("[backup] Bucket de storage ainda não existe (nenhuma imagem enviada até agora) — pulando, backup segue só com o banco.");
      } else {
        throw error;
      }
    }
  } else {
    console.warn("[backup] S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY não configurados — backup não incluirá as imagens do storage.");
  }

  // 3) Empacota banco + storage num único .tar.gz.
  const bundlePath = process.argv[2] ?? `backups/backup-${stamp}.tar.gz`;
  await mkdir(dirname(bundlePath), { recursive: true });

  // 4) Criptografia (opcional, mas fortemente recomendada em produção) — AES-256-GCM
  // com chave derivada por scrypt, mesmo algoritmo de derivação já usado pra
  // senha de admin/staff neste projeto. Sem BACKUP_ENCRYPTION_KEY configurada,
  // o arquivo final fica sem criptografia (comportamento antigo preservado).
  const encryptionKey = process.env.BACKUP_ENCRYPTION_KEY;
  const finalPath = encryptionKey ? `${bundlePath}.enc` : bundlePath;
  partialPath = `${finalPath}.part`;
  const tarPath = encryptionKey ? `${tempRoot}/bundle.tar.gz` : partialPath;
  console.log("[backup] Compactando...");
  await execFileAsync("tar", ["-czf", tarPath, "-C", workDir, "."]);
  if (encryptionKey) {
    console.log("[backup] Criptografando...");
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const derivedKey = await scrypt(encryptionKey, salt, 32);
    const cipher = createCipheriv("aes-256-gcm", derivedKey, iv);
    const output = createWriteStream(partialPath);
    output.write(salt);
    output.write(iv);
    await pipeline(createReadStream(tarPath), cipher, output, { end: false });
    output.write(cipher.getAuthTag());
    output.end();
    await new Promise((resolve, reject) => output.on("finish", resolve).on("error", reject));
  } else {
    console.warn("[backup] BACKUP_ENCRYPTION_KEY não configurada — backup salvo sem criptografia.");
  }
  await rename(partialPath, finalPath);
  console.log(`[backup] Pronto: ${finalPath}`);
  // Antes da cópia externa: se ela falhar, o disco não pode ir enchendo.
  await removeOldBackups(finalPath, retentionDays);

  // 5) Cópia externa (opcional) — sem isso, perder a VPS inteira também perde
  // o backup que estava só nela. Qualquer destino compatível com S3 serve
  // (Backblaze B2, outra conta AWS, etc.), bastando preencher as variáveis.
  const offsiteBucket = process.env.BACKUP_OFFSITE_S3_BUCKET;
  const offsiteKeyId = process.env.BACKUP_OFFSITE_S3_ACCESS_KEY_ID;
  const offsiteSecret = process.env.BACKUP_OFFSITE_S3_SECRET_ACCESS_KEY;
  if (offsiteBucket && offsiteKeyId && offsiteSecret) {
    console.log("[backup] Enviando cópia para o destino externo...");
    const offsiteClient = new S3Client({
      region: process.env.BACKUP_OFFSITE_S3_REGION || "us-east-1",
      endpoint: process.env.BACKUP_OFFSITE_S3_ENDPOINT || undefined,
      forcePathStyle: Boolean(process.env.BACKUP_OFFSITE_S3_ENDPOINT),
      credentials: { accessKeyId: offsiteKeyId, secretAccessKey: offsiteSecret },
    });
    const key = basename(finalPath);
    await offsiteClient.send(new PutObjectCommand({ Bucket: offsiteBucket, Key: key, Body: createReadStream(finalPath) }));
    console.log(`[backup] Cópia externa enviada: ${key}`);
  } else {
    console.warn("[backup] BACKUP_OFFSITE_S3_* não configurado — backup ficou só nesta VPS. Configure pra ter cópia fora daqui.");
  }
}

try {
  await backup();
} catch (error) {
  console.error("[backup] FALHOU:", error);
  process.exitCode = 1;
  await alertFailure(String(error?.stderr || error?.message || error).slice(0, 500));
} finally {
  // Dump e imagens em texto puro nunca ficam para trás, nem quando dá erro.
  await rm(tempRoot, { recursive: true, force: true });
  if (partialPath) await rm(partialPath, { force: true });
}
