import { configDefaults, defineConfig } from "vitest/config";
import { nodeTestFiles } from "./tooling/vitest-node-tests";
import FrontendSequencer from "./tooling/vitest-sequencer";

export default defineConfig({
  // Keep Vitest's timing/order metadata through npm ci, within this checkout.
  // Every test still executes; this is not a cached-pass or shared build target.
  cacheDir: ".vitest-cache",
  test: {
    environment: "jsdom",
    setupFiles: ["./src/__tests__/setup.ts"],
    sequence: { sequencer: FrontendSequencer },
    projects: [
      {
        extends: true,
        test: { name: "node", environment: "node", include: nodeTestFiles },
      },
      {
        extends: true,
        test: {
          name: "dom",
          include: ["src/__tests__/**/*.test.ts", "src/__tests__/**/*.test.tsx"],
          exclude: [...configDefaults.exclude, ...nodeTestFiles],
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/__tests__/**",
        "src/vite-env.d.ts",
        "src/types.ts",
        "src/main.tsx",
        "src/hooks/useDevBridge.ts",
        "src/services/devBridgeEvents.ts",
        "src/parsers/index.ts",
        "src/harness/index.ts",
      ],
    },
  },
});
