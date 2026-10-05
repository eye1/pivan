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
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) {
    const extension = path.slice(path.lastIndexOf("."));
    return textExtensions.has(extension) || !path.includes(".") ? [path] : [];
  }
  return readdirSync(path).flatMap((entry) => collectTextFiles(join(path, entry)));
}

// Runner dispatch/stage contracts belong to executable Python fixtures, not command inventories.
describe("validation command documentation", () => {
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
          if (!unsupportedFlag || allowedWarningPattern.test(line)) return [];
          return `${displayPath}:${index + 1}: ${unsupportedFlag}: ${line.trim()}`;
        });
    });
    expect(violations).toEqual([]);
  });
});
