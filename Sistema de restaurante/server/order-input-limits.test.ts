import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { describe, expect, it } from "vitest";
import type { TrpcContext } from "./_core/context";
import { TRPC_MAX_BATCH_SIZE } from "./_core/trpcLimits";
import { publicProcedure, router } from "./_core/trpc";
import { appRouter } from "./routers";
import { roundItemSchema } from "./routers/table";

const caller = (ip: string) => appRouter.createCaller({ user: null, req: { ip, protocol: "https", headers: {} }, res: {} } as unknown as TrpcContext);
const item = { productId: 1, quantity: 1, addonOptionIds: [] as number[] };
const checkout = { fulfillmentType: "PICKUP" as const, paymentMethod: "CASH" as const, customer: { name: "Teste", phone: "85999991234" }, operationId: "limite-0001" };

describe("limites de entrada dos pedidos", () => {
  it("recusa mais de 50 linhas e mais de 30 adicionais por item", async () => {
    const many = Array.from({ length: 51 }, () => item);
    const addons = Array.from({ length: 31 }, (_, index) => index + 1);
    await expect(caller("203.0.113.150").order.create({ ...checkout, items: many })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("50 itens") });
    await expect(caller("203.0.113.150").order.preview({ items: many, fulfillmentType: "PICKUP" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller("203.0.113.150").order.preview({ items: [{ ...item, addonOptionIds: addons }], fulfillmentType: "PICKUP" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(roundItemSchema.safeParse({ ...item, addonOptionIds: addons }).success).toBe(false);
  });

  it("limita as consultas de preço por IP", async () => {
    const preview = () => caller("203.0.113.151").order.preview({ items: [item], fulfillmentType: "PICKUP" }).catch(error => error);
    for (let attempt = 0; attempt < 600; attempt += 1) await preview();
    expect(await preview()).toMatchObject({ code: "TOO_MANY_REQUESTS" });
  }, 30_000);

  it("o servidor recusa lote maior que o teto e o index o configura", async () => {
    const app = express();
    app.use("/trpc", createExpressMiddleware({ router: router({ ping: publicProcedure.query(() => 1) }), createContext: () => ({}) as TrpcContext, maxBatchSize: TRPC_MAX_BATCH_SIZE }));
    const server = createServer(app);
    await new Promise<void>(done => server.listen(0, done));
    try {
      const url = (size: number) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/trpc/${Array(size).fill("ping").join(",")}?batch=1`;
      expect((await fetch(url(TRPC_MAX_BATCH_SIZE))).status).toBe(200);
      expect((await fetch(url(TRPC_MAX_BATCH_SIZE + 1))).status).toBe(400);
    } finally {
      server.close();
    }
    expect(readFileSync(resolve(import.meta.dirname, "_core/index.ts"), "utf8")).toContain("maxBatchSize: TRPC_MAX_BATCH_SIZE");
  });
});
