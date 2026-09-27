import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

it("locked Vitest worker throttling preserves test selection, assertions and child status", () => {
  const root = mkdtempSync(join(tmpdir(), "pivan workers "));
  try {
    const vitest = pathToFileURL(resolve("node_modules/vitest/dist/index.js")).href;
    const fixture = `import { test, expect } from ${JSON.stringify(vitest)};
      test('unchanged assertion', () => expect(2 + 2).toBe(4));`;
    for (const file of ["one.test.mjs", "two.test.mjs"]) {
      writeFileSync(join(root, file), fixture);
    }
    const driver = `import { startVitest } from 'vitest/node';
      const ctx = await startVitest('test', [], {
        root: ${JSON.stringify(root)}, config: false, environment: 'node',
        watch: false, reporters: ['json'], outputFile: ${JSON.stringify(join(root, "result.json"))}
      });
      if (!ctx) throw new Error('no Vitest context');
      console.error('selected-workers=' + ctx.config.maxWorkers);
      await ctx.close();`;
    for (const failing of [false, true]) {
      if (failing) {
        writeFileSync(join(root, "two.test.mjs"), fixture.replace("toBe(4)", "toBe(5)"));
      }
      const results = [1, 2].map((workers) => {
        const result = spawnSync(
          "/bin/bash",
          [
            "scripts/local-full-ci.sh",
            "--focused",
            "--",
            process.execPath,
            "--input-type=module",
            "-e",
            driver,
          ],
          {
            env: { ...process.env, VITEST_MAX_WORKERS: String(workers) },
            encoding: "utf8",
            timeout: 20000,
          },
        );
        expect(result.error).toBeUndefined();
        expect(result.status, result.stdout + result.stderr).toBe(failing ? 1 : 0);
        expect(result.stderr).toContain(`selected-workers=${workers}`);
        expect(result.stdout).not.toContain("profile passed");
        const report = JSON.parse(readFileSync(join(root, "result.json"), "utf8"));
        return {
          count: report.numTotalTests,
          passed: report.numPassedTests,
          failed: report.numFailedTests,
          names: report.testResults.map((entry: { name: string }) => entry.name).sort(),
        };
      });
      expect(results[0]).toEqual(results[1]);
      expect(results[0].count).toBe(2);
      expect(results[0].failed).toBe(failing ? 1 : 0);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60000);
