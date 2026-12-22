import { describe, expect, it } from "vitest";
import { printsReceiptOnAccept } from "./kitchenTv";

describe("comprovante no aceite conforme a modalidade da cozinha", () => {
  it("só TV liberada não imprime; o resto imprime, inclusive sem informação ou sem liberação", () => {
    expect(printsReceiptOnAccept({ allowed: true, mode: "TV" })).toBe(false);
    expect(printsReceiptOnAccept({ allowed: true, mode: "BOTH" })).toBe(true);
    expect(printsReceiptOnAccept({ allowed: true, mode: "PRINT" })).toBe(true);
    expect(printsReceiptOnAccept({ allowed: false, mode: "TV" })).toBe(true);
    expect(printsReceiptOnAccept(undefined)).toBe(true);
  });
});
