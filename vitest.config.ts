import { configDefaults, defineConfig } from "vitest/config";
import testTypes from "./frontend-tooling/frontend-test-types.json" with { type: "json" };
import { nodeTypeGlobs } from "./frontend-tooling/frontend-test-types.mjs";
import FrontendSequencer from "./frontend-tooling/vitest-sequencer.ts";

const legacyNodeFiles = Object.entries(testTypes.legacy)
  .filter(([, project]) => project === "node")
  .map(([file]) => file);
const nodeTestFiles = [...nodeTypeGlobs, ...legacyNodeFiles];

export default defineConfig({
  cacheDir: ".vitest-cache",
  test: {
    environment: "jsdom",
    clearMocks: false,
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
