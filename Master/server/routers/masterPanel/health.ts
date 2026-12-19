import { TRPCError } from "@trpc/server";
import { getHealthSnapshot, runManualHealthCheck } from "../../_core/instanceHealth";
import { platformAdminProcedureFor, router } from "../../_core/trpc";
import { allowedSystems } from "../../_core/systemAccess";

// Mesma área do painel de Manutenção: não cria permissão nova.
// A verificação periódica é ligada em server/_core/index.ts, depois que o servidor sobe.
const healthProcedure = platformAdminProcedureFor("manutencao");

export const masterPanelHealthRouter = router({
  list: healthProcedure.query(({ ctx }) => getHealthSnapshot(allowedSystems(ctx.platformAdmin))),
  checkNow: healthProcedure.mutation(async ({ ctx }) => {
    const result = await runManualHealthCheck();
    if (!result.ok) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Aguarde ${result.retryAfterSeconds}s para verificar de novo.` });
    return getHealthSnapshot(allowedSystems(ctx.platformAdmin));
  }),
});
