// @vitest-environment node
// The config imports build tooling; it must use Node's native typed-array realm.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import config from "../../vitest.config";

test("Vitest timing cache belongs to the checkout, outside npm ci's deletion root", () => {
  expect(config.cacheDir).toBe(".vitest-cache");
  const ignores = readFileSync(new URL("../../.gitignore", import.meta.url), "utf8");
  expect(ignores.split("\n")).toContain("/.vitest-cache/");
});

test("cache relocation retains isolated ordinary frontend test enrollment", () => {
  expect(config.test?.isolate).not.toBe(false);
  expect(config.test?.clearMocks).toBe(false);
  // Root globs would concatenate into the node project's explicit include list.
  expect(config.test?.include).toBeUndefined();
  expect(config.test?.projects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        extends: true,
        test: expect.objectContaining({
          name: "dom",
          include: ["src/__tests__/**/*.test.ts", "src/__tests__/**/*.test.tsx"],
        }),
      }),
    ]),
  );
});
