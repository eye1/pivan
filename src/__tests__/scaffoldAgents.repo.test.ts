import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scaffoldRoot = resolve(__dirname, "../../src-tauri/workspace-scaffold");
const bundleRoot = resolve(__dirname, "../../src-tauri/harness-skills");
const ownership = JSON.parse(
  readFileSync(resolve(scaffoldRoot, "scaffold-ownership.json"), "utf8"),
) as { files: Array<{ path: string; ownership: string }> };

describe("app-owned harness skill packaging", () => {
  it("ships every built-in with loadable metadata and preserves the optional registry seed", () => {
    const names = readdirSync(resolve(bundleRoot, ".agents/skills"));
    expect(names.sort()).toEqual([
      "bash-cli",
      "ci-design",
      "clean-code",
      "delivery-engineering",
      "documentation",
      "epic",
      "gh-git",
      "pragmatic-engineering",
      "resolve-conflicts",
      "smoke-testing",
      "task",
      "ui-design",
    ]);
    for (const name of names) {
      const path = `.agents/skills/${name}/SKILL.md`;
      const text = readFileSync(resolve(bundleRoot, path), "utf8");
      const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
      expect(frontmatter, path).not.toBeNull();
      expect(frontmatter![1].match(/^name: (.+)$/m)?.[1], path).toBe(basename(dirname(path)));
      expect(frontmatter![1], path).toMatch(/^description: \S/m);
    }
    expect(ownership.files.filter((file) => file.path.startsWith(".agents/skills/"))).toEqual([
      { path: ".agents/skills/plugins.json", ownership: "workspace-mutable-seed" },
    ]);
  });

  it("is a prompt-free native resource package and embeds the complete skill/helper inventory", () => {
    const manifest = JSON.parse(readFileSync(resolve(bundleRoot, "package.json"), "utf8"));
    expect(manifest.pi).toEqual({
      extensions: [],
      skills: ["./.agents/skills"],
      prompts: [],
      themes: [],
    });
    const native = readFileSync(resolve(bundleRoot, "../src/bundled_skills.rs"), "utf8");
    const walk = (directory: string, prefix = ""): string[] =>
      readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = `${prefix}${entry.name}`;
        return entry.isDirectory() ? walk(resolve(directory, entry.name), `${path}/`) : [path];
      });
    const paths = walk(bundleRoot).sort();
    const embedded = [
      ...native.matchAll(/include_bytes!\(\s*"\.\.\/harness-skills\/([^"]+)"\s*\)/g),
    ]
      .map((match) => match[1])
      .sort();
    expect(embedded).toEqual(paths);
    expect(paths.some((path) => path.startsWith("prompts/"))).toBe(false);
    expect(ownership.files.some((file) => file.path.startsWith(".agents/commands/"))).toBe(false);
    expect(paths).toContain(".agents/skills/task/task-state.md");
    expect(paths).toContain(".agents/skills/task/task-execution.md");
  });

  it("keeps installed harness references out of embedded workspace docs", () => {
    expect(ownership.files.some((file) => file.path.startsWith("docs/"))).toBe(false);
  });
});
