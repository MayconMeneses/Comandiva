/**
 * Máximo de chamadas num mesmo pedido HTTP (lote do tRPC). Sem teto, um único
 * POST repetia a mesma rota milhares de vezes. O cliente divide os lotes no
 * mesmo número (client/src/main.tsx), então a tela nunca bate nele.
 */
export const TRPC_MAX_BATCH_SIZE = 20;
