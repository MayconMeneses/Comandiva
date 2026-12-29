import { CATALOG_CACHE_BUSTER, CATALOG_CACHE_MAX_AGE_MS, CATALOG_DEHYDRATE_OPTIONS, catalogPersister } from "@/lib/catalogPersistence";
import { loadOperationalSnapshot } from "@/lib/operationalSnapshotCache";
import { registerServiceWorker } from "@/lib/registerServiceWorker";
import { trpc } from "@/lib/trpc";
import { QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { httpBatchLink } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { TRPC_MAX_BATCH_SIZE } from "../../server/_core/trpcLimits";
import App from "./App";
import UpdatePrompt from "./components/UpdatePrompt";
import { API_URL } from "./const";
import "./index.css";

// staleTime padrão: sem isso (staleTime: 0), toda vez que o admin volta o
// foco pra aba, TODAS as queries ativas da tela (várias, com DashboardLayout
// montando vários sub-paineis de uma vez) refazem fetch simultaneamente,
// mesmo que os dados tenham menos de 1 segundo. Telas que precisam de dado
// mais fresco (ex.: refetchInterval do kanban/painel de mesas) continuam
// atualizando no intervalo configurado normalmente — refetchInterval não é
// afetado por staleTime. Overrides pontuais (ex.: DashboardLayout `mySnapshot`)
// continuam valendo por cima deste padrão.
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: API_URL,
      transformer: superjson,
      maxItems: TRPC_MAX_BATCH_SIZE,
      fetch(input, init) {
        return globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: "include",
        });
      },
    }),
  ],
});

// A leitura já apaga a cópia vencida do painel, mesmo que ninguém abra o painel.
void loadOperationalSnapshot();

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: catalogPersister,
        maxAge: CATALOG_CACHE_MAX_AGE_MS,
        buster: CATALOG_CACHE_BUSTER,
        dehydrateOptions: CATALOG_DEHYDRATE_OPTIONS,
      }}
    >
      <App />
      <UpdatePrompt register={registerServiceWorker} />
    </PersistQueryClientProvider>
  </trpc.Provider>,
);
