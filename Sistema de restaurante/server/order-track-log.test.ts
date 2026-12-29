import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("./_core/alerts", () => ({ sendOwnerAlert: vi.fn() }));
const { alertOnUnintentionalInternalError } = await import("./_core/trpc");

describe("log de erro da consulta de pedido", () => {
  it("não registra telefone nem código de pedido quando o banco falha", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const cause = new DrizzleQueryError("select * from orders where customerPhone = ? and publicCode = ?", ["85999991234", "PX-ABC123"], Object.assign(new Error("caiu"), { code: "ECONNRESET" }));
    alertOnUnintentionalInternalError({ code: "INTERNAL_SERVER_ERROR", cause }, "order.track");
    const logged = spy.mock.calls.map(call => call.map(value => (typeof value === "string" ? value : JSON.stringify(value, Object.getOwnPropertyNames(value)))).join(" ")).join("\n");
    spy.mockRestore();
    expect(logged).toContain("ECONNRESET");
    expect(logged).not.toContain("85999991234");
    expect(logged).not.toContain("PX-ABC123");
  });
});
