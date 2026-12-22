import { and, count, eq, isNull, lt, or } from "drizzle-orm";
import { nowInSeconds } from "../_core/platformSession";
import { getDb } from "./client";
import { platformAdminRecoveryCodes, platformAdmins } from "../../drizzle/schema";

/**
 * Código do aplicativo (TOTP) e códigos de recuperação de platform_admins. Mesma regra de
 * platformAdminSecurity.ts: só login, segurança e scripts de CLI importam daqui, e nada vai
 * direto numa resposta de tRPC.
 */

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  return db;
}

/**
 * Anti-replay: só aceita o passo se for MAIOR que o último já usado. A condição vai no
 * próprio UPDATE (atômico): dois logins simultâneos com o mesmo código não passam os dois.
 */
export async function claimTotpStep(id: number, step: number): Promise<boolean> {
  const db = await requireDb();
  const result = await db
    .update(platformAdmins)
    .set({ totpLastStep: step })
    .where(and(eq(platformAdmins.id, id), or(isNull(platformAdmins.totpLastStep), lt(platformAdmins.totpLastStep, step))));
  return result[0].affectedRows === 1;
}

const recoveryRows = (adminId: number, hashes: string[]) => hashes.map(codeHash => ({ adminId, codeHash, createdAt: Date.now() }));

/** Liga (ou troca de celular): segredo já CRIPTOGRAFADO, passo do primeiro código, códigos de recuperação novos e sessões antigas derrubadas, tudo numa transação. */
export async function enablePlatformAdminTotp(id: number, encryptedSecret: string, step: number, recoveryCodeHashes: string[]): Promise<void> {
  const db = await requireDb();
  await db.transaction(async tx => {
    await tx
      .update(platformAdmins)
      .set({ totpEnabled: true, totpSecret: encryptedSecret, totpLastStep: step, sessionsValidAfter: nowInSeconds(), updatedAt: Date.now() })
      .where(eq(platformAdmins.id, id));
    await tx.delete(platformAdminRecoveryCodes).where(eq(platformAdminRecoveryCodes.adminId, id));
    await tx.insert(platformAdminRecoveryCodes).values(recoveryRows(id, recoveryCodeHashes));
  });
}

/** Desliga: zera segredo, passo e códigos de recuperação e derruba as sessões. Usado pela tela Segurança e pelo script de reset. */
export async function disablePlatformAdminTotp(id: number): Promise<void> {
  const db = await requireDb();
  await db.transaction(async tx => {
    await tx
      .update(platformAdmins)
      .set({ totpEnabled: false, totpSecret: null, totpLastStep: null, sessionsValidAfter: nowInSeconds(), updatedAt: Date.now() })
      .where(eq(platformAdmins.id, id));
    await tx.delete(platformAdminRecoveryCodes).where(eq(platformAdminRecoveryCodes.adminId, id));
  });
}

export async function replacePlatformAdminRecoveryCodes(id: number, recoveryCodeHashes: string[]): Promise<void> {
  const db = await requireDb();
  await db.transaction(async tx => {
    await tx.delete(platformAdminRecoveryCodes).where(eq(platformAdminRecoveryCodes.adminId, id));
    await tx.insert(platformAdminRecoveryCodes).values(recoveryRows(id, recoveryCodeHashes));
  });
}

/** Uso único: o UPDATE só acerta se usedAt ainda é NULL. Duas tentativas simultâneas com o mesmo código: só uma passa. */
export async function consumeRecoveryCode(adminId: number, codeHash: string): Promise<boolean> {
  const db = await requireDb();
  const result = await db
    .update(platformAdminRecoveryCodes)
    .set({ usedAt: Date.now() })
    .where(and(eq(platformAdminRecoveryCodes.adminId, adminId), eq(platformAdminRecoveryCodes.codeHash, codeHash), isNull(platformAdminRecoveryCodes.usedAt)));
  return result[0].affectedRows === 1;
}

export async function countUnusedRecoveryCodes(adminId: number): Promise<number> {
  const db = await requireDb();
  const [row] = await db
    .select({ total: count() })
    .from(platformAdminRecoveryCodes)
    .where(and(eq(platformAdminRecoveryCodes.adminId, adminId), isNull(platformAdminRecoveryCodes.usedAt)));
  return Number(row?.total ?? 0);
}
