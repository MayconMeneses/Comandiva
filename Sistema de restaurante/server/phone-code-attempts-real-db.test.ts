import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { phoneVerificationCodes } from "../drizzle/schema";
import { getDb } from "./db/client";
import { createPhoneVerificationCode, verifyPhoneVerificationCode } from "./db/dataRights";

/** Chamadas em paralelo não furam o teto de tentativas do código SMS (MySQL real). */
describe.skipIf(!process.env.DATABASE_URL)("código SMS em paralelo", () => {
  const phones = [`87${String(Date.now()).slice(-9)}`, `88${String(Date.now()).slice(-9)}`];

  afterAll(async () => {
    const db = (await getDb())!;
    for (const phone of phones) await db.delete(phoneVerificationCodes).where(eq(phoneVerificationCodes.phone, phone));
  });

  it("20 chutes simultâneos consomem só 5 tentativas", async () => {
    const code = await createPhoneVerificationCode(phones[0]!);
    const wrong = code === "000000" ? "000001" : "000000";
    const results = await Promise.all(Array.from({ length: 20 }, () => verifyPhoneVerificationCode(phones[0]!, wrong)));
    expect(results.filter(result => !result.ok && result.reason === "wrong_code")).toHaveLength(5);
    expect(await verifyPhoneVerificationCode(phones[0]!, code)).toEqual({ ok: false, reason: "too_many_attempts" });
  });

  it("o código certo vale uma vez só, mesmo em paralelo", async () => {
    const code = await createPhoneVerificationCode(phones[1]!);
    const results = await Promise.all(Array.from({ length: 4 }, () => verifyPhoneVerificationCode(phones[1]!, code)));
    expect(results.filter(result => result.ok)).toHaveLength(1);
  });
});
