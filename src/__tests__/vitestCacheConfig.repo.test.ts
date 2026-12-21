// @vitest-environment node
import { spawnSync } from "node:child_process";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import config from "../../vitest.config";

test("Vitest timing cache belongs to the checkout, outside npm ci's deletion root", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const dir = relative(root, resolve(root, config.cacheDir ?? "node_modules/.vite"));
  expect(dir).toBeTruthy();
  expect(isAbsolute(dir) || dir.split(sep)[0] === "..").toBe(false);
  expect(dir.split(sep)[0]).not.toBe("node_modules");
  const ignored = spawnSync("git", ["check-ignore", "--no-index", "-v", "-z", "--stdin"], {
    cwd: root,
    input: `${dir}/timings.json\0`,
    encoding: "utf8",
    timeout: 5000,
  });
  expect(ignored.status, ignored.stderr).toBe(0);
  const [source, , pattern] = ignored.stdout.split("\0");
  expect(source).toBe(".gitignore");
  expect(pattern?.startsWith("!")).toBe(false);
});

test("cache relocation retains isolated ordinary frontend test enrollment", () => {
  expect(config.test?.isolate).not.toBe(false);
  expect(config.test?.clearMocks).toBe(false);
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
