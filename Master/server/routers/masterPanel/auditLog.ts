import { z } from "zod";
import { listPlatformAuditLog } from "../../db/auditLog";
import { platformAdminProcedureFor, router } from "../../_core/trpc";
import { allowedSystems } from "../../_core/systemAccess";
import { SYSTEM_KEYS } from "../../../shared/systems";

export const masterPanelAuditLogRouter = router({
  list: platformAdminProcedureFor("auditoria")
    .input(
      z.object({
        action: z.string().optional(),
        entityType: z.string().optional(),
        entityId: z.number().int().positive().optional(),
        beforeId: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }).optional(),
    )
    .query(({ input, ctx }) => {
      const systems = allowedSystems(ctx.platformAdmin);
      return listPlatformAuditLog({ ...input, systems: systems.length < SYSTEM_KEYS.length ? systems : undefined });
    }),
});
