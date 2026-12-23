import { describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

vi.mock("./_core/license", () => ({ getLicenseSnapshot: vi.fn().mockResolvedValue({ planKey: "premium", kitchenTv: { allowed: true, mode: "TV" } }), getLicenseUsage: vi.fn(), fetchPlanCatalog: vi.fn(), forceSyncLicense: vi.fn() }));
import { adminLicenseRouter } from "./routers/admin/license";

const ctx = (role?: string) => ({ user: role ? { id: 2, role } : null, supportSession: null, req: {}, res: {} }) as unknown as TrpcContext;

describe("modalidade da cozinha para quem aceita pedido", () => {
  it("a equipe lê só a modalidade; a licença inteira continua restrita e sem login nada abre", async () => {
    const staff = adminLicenseRouter.createCaller(ctx("staff"));
    await expect(staff.kitchenTv()).resolves.toEqual({ allowed: true, mode: "TV" });
    await expect(staff.mySnapshot()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(adminLicenseRouter.createCaller(ctx()).kitchenTv()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
