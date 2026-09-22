import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtures: string[] = [];

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "pivan coverage fixture "));
  fixtures.push(root);
  for (const dir of ["scripts", "bin", "coverage", "src/hooks"]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  copyFileSync(join(repoRoot, "scripts/coverage.sh"), join(root, "scripts/coverage.sh"));
  writeFileSync(
    join(root, "bin/npx"),
    '#!/bin/bash\nprintf "%s\\n" "$@" > "$COVERAGE_FIXTURE_ARGS"\necho "fixture Vitest output"\nexit "${COVERAGE_FIXTURE_STATUS:-0}"\n',
    { mode: 0o755 },
  );
  const env = { ...process.env };
  delete env.BASH_ENV;
  delete env.ENV;
  return {
    root,
    run: (status = 0) =>
      spawnSync("/bin/bash", [join(root, "scripts/coverage.sh")], {
        cwd: root,
        encoding: "utf8",
        env: {
          ...env,
          PATH: `${join(root, "bin")}:${env.PATH ?? ""}`,
          COVERAGE_FIXTURE_ARGS: join(root, "argv.txt"),
          COVERAGE_FIXTURE_STATUS: String(status),
        },
      }),
  };
}

describe("coverage report helper (stubbed Vitest; no coverage instrumentation)", () => {
  it("requests coverage and generates per-module values and missing-module placeholders", () => {
    const { root, run } = fixture();
    const module = "src/hooks/useFileEntryActions.ts";
    writeFileSync(join(root, module), "first line\nsecond line\n");
    writeFileSync(
      join(root, "coverage/coverage-summary.json"),
      JSON.stringify({
        [join(root, module)]: {
          statements: { pct: 81.25 },
          branches: { pct: 50 },
          functions: { pct: 75 },
        },
      }),
    );
    const result = run();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(root, "argv.txt"), "utf8").split("\n")).toEqual([
      "vitest",
      "run",
      "--coverage",
      "",
    ]);
    const report = readFileSync(join(root, "coverage/gap-report.md"), "utf8");
    expect(report).toContain(`# Coverage Gap Report — T048 v3`);
    expect(report).toContain(`| \`${module}\` | 2 | 81.25% | 50% | 75% |`);
    expect(report).toContain("| `src/hooks/useTabFileOpening.ts` | ? | ?% | ?% | ?% |");
    expect(report.match(/^\| `src\//gm)).toHaveLength(15);
    expect(result.stdout).toContain("Report written to coverage/gap-report.md");
  });

  it("fails when Vitest succeeds without a coverage summary", () => {
    const { root, run } = fixture();
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("ERROR: coverage summary not found");
    expect(existsSync(join(root, "coverage/gap-report.md"))).toBe(false);
  });

  it("propagates nonzero Vitest status through the tail pipeline before reporting", () => {
    const { root, run } = fixture();
    writeFileSync(join(root, "coverage/coverage-summary.json"), "{}");
    const result = run(17);
    expect(result.status).toBe(17);
    expect(result.stdout).toContain("fixture Vitest output");
    expect(result.stdout).not.toContain("Per-file coverage");
    expect(existsSync(join(root, "coverage/gap-report.md"))).toBe(false);
  });
});
