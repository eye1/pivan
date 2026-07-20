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
  it("local-full-ci.sh includes Node push checks (cacheless JS format, lint, build, knip)", () => {
    const script = readFileSync("scripts/local-full-ci.sh", "utf8");
    expect(script).toMatch(/npm run -s format:js:ci/);
    expect(script).toMatch(/npm run -s lint/);
    expect(script).toMatch(/npm run -s build/);
    expect(script).toMatch(/npx knip --production/);
    // Node push checks must appear before expensive Rust stages.
    const nodeIdx = script.indexOf("npm run -s format:js:ci");
    const rustFmtIdx = script.indexOf("npm run -s format:rust");
    expect(nodeIdx).toBeLessThan(rustFmtIdx);
  });

  it("format:js:ci script is cacheless (no --cache flag)", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["format:js:ci"]).toBeDefined();
    expect(pkg.scripts["format:js:ci"]).not.toContain("--cache");
    expect(pkg.scripts["format:js:ci"]).toContain("prettier --check");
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
