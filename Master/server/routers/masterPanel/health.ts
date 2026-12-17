import { TRPCError } from "@trpc/server";
import { getHealthSnapshot, runManualHealthCheck } from "../../_core/instanceHealth";
import { platformAdminProcedureFor, router } from "../../_core/trpc";

// Mesma área do painel de Manutenção: não cria permissão nova.
// A verificação periódica é ligada em server/_core/index.ts, depois que o servidor sobe.
const healthProcedure = platformAdminProcedureFor("manutencao");

export const masterPanelHealthRouter = router({
  list: healthProcedure.query(() => getHealthSnapshot()),
  checkNow: healthProcedure.mutation(async () => {
    const result = await runManualHealthCheck();
    if (!result.ok) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Aguarde ${result.retryAfterSeconds}s para verificar de novo.` });
    return getHealthSnapshot();
  }),
});
