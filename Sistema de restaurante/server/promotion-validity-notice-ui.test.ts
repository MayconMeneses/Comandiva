import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "../client/src/components/admin/PromotionManager.tsx"), "utf8");

describe("validade da promoção", () => {
  it("o admin é avisado de que o campo não limita o desconto", () => {
    expect(source).toContain("A validade é só informativa: não limita o desconto.");
  });
});
