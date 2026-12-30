import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { queryLoadState } from "./queryLoadState";

const ready = { status: "success", fetchStatus: "idle", error: null } as const;
const loading = { status: "pending", fetchStatus: "fetching", error: null } as const;

afterEach(() => onlineManager.setOnline(true));

describe("queryLoadState", () => {
  it("consulta de verdade sem internet: offline, não pronta com lista vazia", () => {
    onlineManager.setOnline(false);
    const client = new QueryClient();
    const observer = new QueryObserver(client, { queryKey: ["cardapio"], queryFn: async () => [] });
    const stop = observer.subscribe(() => {});
    expect(observer.getCurrentResult().isLoading).toBe(false);
    expect(queryLoadState(ready, observer.getCurrentResult())).toBe("offline");
    stop();
    client.clear();
  });

  it("carregando, com erro e pronta", () => {
    expect(queryLoadState(ready, loading)).toBe("loading");
    expect(queryLoadState(ready, { status: "error", fetchStatus: "idle", error: new Error("x") })).toBe("error");
    expect(queryLoadState(ready, ready)).toBe("ready");
  });
});
