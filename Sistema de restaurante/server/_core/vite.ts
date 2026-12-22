import express, { type Express } from "express";
import fs from "fs";
import { type Server } from "http";
import { nanoid } from "nanoid";
import path from "path";
import { createServer as createViteServer } from "vite";
import { isKnownClientPath } from "../../shared/clientRoutes";
import viteConfig from "../../vite.config";

// Endereço que não é tela do app recebe a mesma página (o React mostra o "não
// encontrada"), mas com 404: buscadores e scanners deixam de vê-lo como válido.
export function statusForPage(originalUrl: string): 200 | 404 {
  return isKnownClientPath(originalUrl.split("?")[0]) ? 200 : 404;
}

export async function setupVite(app: Express, server: Server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(statusForPage(url)).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

export function serveStatic(app: Express) {
  const distPath =
    process.env.NODE_ENV === "development"
      ? path.resolve(import.meta.dirname, "../..", "dist", "public")
      : path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  // Arquivos em /assets têm hash no nome (Vite) — nunca mudam de conteúdo sob
  // o mesmo nome, então podem ser cacheados de forma agressiva. Isso evita que
  // cada visitante simultâneo baixe o bundle JS/CSS de novo a cada navegação.
  app.use("/assets", express.static(path.join(distPath, "assets"), { maxAge: "1y", immutable: true }));
  app.use(express.static(distPath));

  // fall through to index.html if the file doesn't exist
  app.use("*", (req, res) => {
    res.status(statusForPage(req.originalUrl)).sendFile(path.resolve(distPath, "index.html"));
  });
}
