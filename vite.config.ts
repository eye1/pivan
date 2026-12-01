import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;
const devPort = Number(process.env.PIVAN_DEV_PORT ?? 1420);
const hmrPort = Number(process.env.PIVAN_DEV_HMR_PORT ?? devPort + 1);

// T1896: the marker scripts/demo_open.mjs writes into its disposable demo workspace.
const DEMO_WORKSPACE_MARKER = "# Disposable Pivan demo workspace\n";

/**
 * Serves the launcher-composed demo mock to a demo-admitted development run.
 * Dev server only (`apply: "serve"`); production builds never include it, and it
 * refuses unless the demo signal, composed file and workspace marker all agree.
 */
function demoMockServer(): Plugin {
  return {
    name: "pivan-demo-mock",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__pivan_demo/mock.json", (_request, response) => {
        const send = (status: number, body: string) => {
          response.statusCode = status;
          response.setHeader("Content-Type", "application/json");
          response.setHeader("Cache-Control", "no-store");
          response.end(body);
        };
        const workspace = process.env.PIVAN_WORKSPACE_ROOT ?? "";
        const composed = process.env.PIVAN_DEMO_MOCK_FILE ?? "";
        let marker = "";
        try {
          marker = readFileSync(join(workspace, "AGENTS.md"), "utf8");
        } catch {
          // A missing marker refuses below.
        }
        if (process.env.VITE_PIVAN_DEMO !== "1" || !composed || marker !== DEMO_WORKSPACE_MARKER) {
          send(403, JSON.stringify({ error: "not a demo-admitted development run" }));
          return;
        }
        try {
          send(200, readFileSync(composed, "utf8"));
        } catch (error) {
          send(500, JSON.stringify({ error: `composed demo mock unreadable: ${String(error)}` }));
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), demoMockServer()],

  // Preserve Vite 7's browser baseline across the Rolldown migration.
  build: { target: ["chrome107", "edge107", "firefox104", "safari16"] },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: devPort,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: hmrPort,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
