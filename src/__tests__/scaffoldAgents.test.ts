import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scaffoldRoot = resolve(__dirname, "../../src-tauri/workspace-scaffold");
const ownership = JSON.parse(
  readFileSync(resolve(scaffoldRoot, "scaffold-ownership.json"), "utf8"),
) as { files: Array<{ path: string; ownership: string }> };

describe("workspace scaffold skill packaging", () => {
  it("ships loadable skill metadata with names matching their directories", () => {
    const skills = ownership.files.filter((file) => file.path.endsWith("/SKILL.md"));
    expect(skills.length).toBeGreaterThan(0);
    for (const { path } of skills) {
      const text = readFileSync(resolve(scaffoldRoot, path), "utf8");
      const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
      expect(frontmatter, path).not.toBeNull();
      expect(frontmatter![1].match(/^name: (.+)$/m)?.[1], path).toBe(basename(dirname(path)));
      expect(frontmatter![1], path).toMatch(/^description: \S/m);
    }
  });

  it("keeps installed harness references out of embedded workspace docs", () => {
    // Reference lookup is exercised by harness CLI tests; packaging must not ship old copies.
    expect(ownership.files.some((file) => file.path.startsWith("docs/"))).toBe(false);
  });
});
