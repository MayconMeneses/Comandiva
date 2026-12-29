import { sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { getDb } from "../db/client";
import { sendOwnerAlert } from "./alerts";

// Com o healthcheck do Docker a cada 10s, três falhas seguidas ≈ 30s sem banco:
// uma oscilação isolada não acorda ninguém.
export const READINESS_ALERT_AFTER = 3;

async function pingDatabase() {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados não conectado");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      db.execute(sql`SELECT 1`),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Timeout ao consultar o banco")), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Rota /readyz. Depois de várias falhas seguidas avisa o dono (alerts.ts já limita a repetição). */
export function createReadinessHandler(ping: () => Promise<unknown> = pingDatabase, alert: typeof sendOwnerAlert = sendOwnerAlert) {
  let failures = 0;
  return async (_req: Request, res: Response) => {
    try {
      await ping();
      failures = 0;
      res.status(200).json({ ok: true });
    } catch (error) {
      failures += 1;
      console.warn("[readyz] Banco de dados indisponível:", error);
      res.status(503).json({ ok: false });
      if (failures >= READINESS_ALERT_AFTER) {
        const detail = error instanceof Error ? error.message : String(error);
        void alert("Sistema fora do ar: banco de dados não responde", `${failures} verificações seguidas falharam.\n\n${detail}`, "readyz", "CRITICAL", "Banco de dados");
      }
    }
  };
}
