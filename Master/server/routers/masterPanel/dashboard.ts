import { getSiteStats } from "../../db/siteEvents";
import { getDashboardSummary } from "../../db/dashboard";
import { z } from "zod";
import { platformAdminProcedureFor, router } from "../../_core/trpc";
import { assertSystemAccess } from "../../_core/systemAccess";
import { SYSTEM_KEYS } from "../../../shared/systems";

// MRR, distribuição de planos e tendência de cadastros são dado de negócio
// sensível — igual a billing/planos/auditoria, gateado por área (achado M4
// da auditoria: antes usava platformAdminProcedure puro, então um "member"
// sem nenhuma área concedida ainda via faturamento da plataforma inteira).
export const masterPanelDashboardRouter = router({
  summary: platformAdminProcedureFor("billing")
    .input(z.object({ systemKey: z.enum(SYSTEM_KEYS).optional() }).optional())
    .query(({ input, ctx }) => getDashboardSummary(assertSystemAccess(ctx.platformAdmin, input?.systemKey ?? "comandiva"))),
  // Medição anônima do site comercial — mesmo gate do resto do dashboard.
  siteStats: platformAdminProcedureFor("billing").query(() => getSiteStats()),
});
