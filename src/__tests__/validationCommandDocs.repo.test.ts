import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("validation commands", () => {
  it("canonical format:js script is cacheless (no --cache flag)", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["format:js"]).toBeDefined();
    expect(pkg.scripts["format:js"]).not.toContain("--cache");
    expect(pkg.scripts["format:js"]).toContain("prettier --check");
  });
});
