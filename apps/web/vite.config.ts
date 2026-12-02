import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { build, defineConfig } from "vite";
import type { InlineConfig, Plugin } from "vite";

const contract = fileURLToPath(new URL("../../packages/contract/src/index.ts", import.meta.url));
const root = fileURLToPath(new URL(".", import.meta.url));

/**
 * O widget.js (src/widget/embed.ts) vai para o site de outras pessoas por um <script> comum: precisa ser um arquivo
 * só, sem import e sem hash no nome. Por isso é construído à parte, em formato IIFE.
 */
function widgetBuild(write: boolean): InlineConfig {
  return {
    configFile: false,
    root,
    logLevel: "warn",
    resolve: { alias: { "@app/contract": contract } },
    build: {
      lib: { entry: "src/widget/embed.ts", formats: ["iife"], name: "LinaWidget", fileName: () => "widget.js" },
      outDir: "dist",
      emptyOutDir: false,
      copyPublicDir: false,
      write,
    },
  };
}

/** No `vite build`, grava dist/widget.js depois do resto. No `vite` (desenvolvimento), serve /widget.js na hora. */
function linaWidget(): Plugin {
  let command: "build" | "serve" = "serve";
  return {
    name: "lina-widget",
    configResolved(config) {
      command = config.command;
    },
    configureServer(server) {
      server.middlewares.use("/widget.js", (_req, res, next) => {
        build(widgetBuild(false))
          .then((result) => {
            const outputs = Array.isArray(result) ? result : [result];
            const chunk = outputs.flatMap((out) => ("output" in out ? out.output : [])).find((file) => file.type === "chunk");
            if (!chunk || chunk.type !== "chunk") throw new Error("widget.js was not built");
            res.setHeader("Content-Type", "text/javascript; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(chunk.code);
          })
          .catch(next);
      });
    },
    async closeBundle() {
      if (command === "build") await build(widgetBuild(true));
    },
  };
}

export default defineConfig({
  plugins: [react(), linaWidget()],
  resolve: {
    // O front lê o contrato direto do fonte: mudou um tipo, a tela já enxerga, sem build no meio.
    alias: { "@app/contract": contract },
  },
  server: {
    port: 5173,
    host: true,
    proxy: { "/api": process.env.API_PROXY ?? "http://localhost:3000" },
    // Dentro do Docker em Windows e macOS o aviso de arquivo alterado não chega; VITE_POLL=1 liga a checagem periódica.
    watch: process.env.VITE_POLL ? { usePolling: true, interval: 300 } : undefined,
  },
});
