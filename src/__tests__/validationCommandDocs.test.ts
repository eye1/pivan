import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const rootsToScan = [
  "README.md",
  "docs",
  "scripts",
  "test-all.sh",
  "package.json",
  ".github/workflows",
];
const textExtensions = new Set([".md", ".sh", ".json", ".yaml", ".yml"]);
const unsupportedTestFlags = [
  "--runInBand",
  "--watchAll",
  "--detectOpenHandles",
  "--forceExit",
  "--testPathPattern",
  "--testNamePattern",
  "--coverageReporters",
];
const allowedWarningPattern =
  /\b(Do not|Jest-only|unsupported|not supported|is not a Vitest|is not installed)\b/i;

function collectTextFiles(path: string): string[] {
  if (!existsSync(path)) {
    return [];
  }

  const stat = statSync(path);
  if (stat.isFile()) {
    const extension = path.slice(path.lastIndexOf("."));
    return textExtensions.has(extension) || !path.includes(".") ? [path] : [];
  }

  return readdirSync(path).flatMap((entry) => collectTextFiles(join(path, entry)));
}

describe("validation command documentation", () => {
  it("local-full-ci.sh includes cheap push-parity checks before expensive stages", () => {
    const script = readFileSync("scripts/local-full-ci.sh", "utf8");
    const cheapCommands = [
      "npm run -s format:js",
      "npm run -s lint",
      "npm run -s build",
      "npm test",
      "npx knip --production",
      "python3 scripts/collect_release_note_fragments.py --check",
      "python3 -m pytest tools/pivan-harness/tests -q",
      "xargs -0 /bin/bash -n",
    ];
    const expensiveCommands = [
      "npm run -s format:rust",
      "cargo clippy --all-targets",
      "cargo build",
      'cargo +"$UDEPS_TOOLCHAIN" udeps',
      "npm run -s test:coverage",
      "cargo llvm-cov",
      "./build-prod.sh --bundles app",
    ];
    for (const command of cheapCommands) {
      expect(script).toContain(command);
    }
    for (const expensive of expensiveCommands) {
      expect(script).toContain(expensive);
      expect(script.indexOf("npm run -s format:js")).toBeLessThan(script.indexOf(expensive));
    }
  });

  it("canonical format:js script is cacheless (no --cache flag)", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["format:js"]).toBeDefined();
    expect(pkg.scripts["format:js"]).not.toContain("--cache");
    expect(pkg.scripts["format:js"]).toContain("prettier --check");
  });

  it("does not reintroduce unsupported Jest-only flags as runnable commands", () => {
    const violations = rootsToScan.flatMap(collectTextFiles).flatMap((file) => {
      const displayPath = relative(process.cwd(), file);
      return readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) => {
          const unsupportedFlag = unsupportedTestFlags.find((flag) => line.includes(flag));
          if (!unsupportedFlag || allowedWarningPattern.test(line)) {
            return [];
          }
          return `${displayPath}:${index + 1}: ${unsupportedFlag}: ${line.trim()}`;
        });
    });

    expect(violations).toEqual([]);
  });
});
