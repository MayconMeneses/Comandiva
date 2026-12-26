import { getOperationalOrders, getRecentCancellations, listPendingServiceRequests, listTablesWithOpenSessions } from "../../db";
import { getLicenseSnapshot } from "../../_core/license";
import { requireAnyFeature, restaurantProcedure, router } from "../../_core/trpc";

/**
 * Orquestra 3 leituras que hoje são consultadas juntas, no mesmo instante, na
 * mesma tela (/painel-pedidos: pedidos + mapa de mesas + solicitações de
 * garçom pendentes) — cada uma continua existindo separada em
 * admin/orders.ts e admin/tables.ts pra quem usa só uma delas (ex.:
 * OrderManagement.tsx, TableConfigManager.tsx). Isto não duplica nenhuma
 * lógica, só agrupa 3 chamadas que já existiam numa única consulta/round-trip
 * quando as 3 são pedidas ao mesmo tempo pelo mesmo polling.
 *
 * `orders_panel` é o recurso base, em todos os planos: abre o painel do atendente mesmo sem cozinha e sem mesas
 * (Essencial) e fecha quando a assinatura não está em dia. `kitchen` e `tables_qr` continuam valendo para o Master
 * que ainda não conhece o recurso novo. Mesas e chamados só vão na resposta de quem tem mesas no plano.
 *
 * Gate por plano (kitchen OU tables_qr): antes só o CLIENTE escondia esta
 * tela com base em `lockedFeatures.kitchen`/`lockedFeatures.tables_qr`
 * (RestaurantOrders.tsx/Kitchen.tsx checam "kitchen"; TablesAdmin.tsx checa
 * "tables_qr") — o procedure em si não tinha nenhum requireFeature, então
 * qualquer conta autenticada (mesmo plano Entrada, sem nenhuma das duas
 * features) conseguia chamar isto direto e ler pedidos/mesas/chamados de
 * garçom via API, contornando a UI. Achado numa varredura, 2026-09-24 — mesmo
 * princípio já documentado no projeto: recurso pago bloqueado de fato no
 * backend, nunca só escondido no frontend.
 *
 * Sem a janela de 24 h do atendente (getOrderHistoryFloor), de propósito: aqui
 * só há pedido em aberto e cancelamento recente, que a equipe precisa resolver
 * seja qual for a idade. O histórico (admin.orders/orderDetail) segue limitado.
 */
export const adminOperationsRouter = router({
  operationalSnapshot: restaurantProcedure.use(requireAnyFeature(["orders_panel", "kitchen", "tables_qr"])).query(async () => {
    const { features } = await getLicenseSnapshot();
    const hasTables = features.includes("tables_qr");
    const [orders, recentCancellations, tables, pendingServiceRequests] = await Promise.all([
      getOperationalOrders(),
      getRecentCancellations(),
      hasTables ? listTablesWithOpenSessions() : Promise.resolve<Awaited<ReturnType<typeof listTablesWithOpenSessions>>>([]),
      hasTables ? listPendingServiceRequests() : Promise.resolve<Awaited<ReturnType<typeof listPendingServiceRequests>>>([]),
    ]);
    // O atendente não lê o plano: é por aqui que as telas dele sabem se mostram a cozinha e as mesas.
    return { orders, recentCancellations, tables, pendingServiceRequests, planAreas: { kitchen: features.includes("kitchen"), tables: hasTables } };
  }),
});
