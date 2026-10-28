import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;
const devPort = Number(process.env.PIVAN_DEV_PORT ?? 1420);
const hmrPort = Number(process.env.PIVAN_DEV_HMR_PORT ?? devPort + 1);

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],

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
