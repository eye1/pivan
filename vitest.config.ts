import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    // Avoid oversubscribing jsdom workers on larger local hosts; CLI overrides remain available.
    maxWorkers: 8,
    setupFiles: ["./src/__tests__/setup.ts"],
    include: ["src/__tests__/**/*.test.ts", "src/__tests__/**/*.test.tsx"],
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
