import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;
const devPort = Number(process.env.PIVAN_DEV_PORT ?? 1420);
const hmrPort = Number(process.env.PIVAN_DEV_HMR_PORT ?? devPort + 1);
const pollForDevEdits = process.platform === "darwin" && process.env.PIVAN_DEV_NO_WATCH === "1";

const DEMO_WORKSPACE_MARKER = "# Disposable Pivan demo workspace\n";

function hasDemoWorkspaceMarker(workspace: string): boolean {
  try {
    return readFileSync(join(workspace, "AGENTS.md"), "utf8") === DEMO_WORKSPACE_MARKER;
  } catch {
    return false;
  }
}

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
        const markedWorkspace = hasDemoWorkspaceMarker(workspace);
        if (process.env.VITE_PIVAN_DEMO !== "1" || !composed || !markedWorkspace) {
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

export default defineConfig(async () => ({
  plugins: [react(), demoMockServer()],

  build: { target: ["chrome107", "edge107", "firefox104", "safari16"] },

  clearScreen: false,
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
      ignored: ["**/src-tauri/**"],
      ...(pollForDevEdits ? { usePolling: true, interval: 500 } : {}),
    },
  },
}));
