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
      "clean-code",
      "delivery-engineering",
      "pragmatic-engineering",
      "rh-epic",
      "rh-gh-git",
      "rh-gh-git-fleet",
      "rh-resolve-conflicts",
      "rh-task",
      "smoke-testing",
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
    expect(paths).toContain(".agents/skills/rh-task/task-state.md");
    expect(paths).toContain(".agents/skills/rh-gh-git-fleet/repo-mechanics.md");
  });

  it("routes engineering judgment through relative skill links, not startup context", () => {
    for (const name of ["clean-code", "delivery-engineering"]) {
      const text = readFileSync(resolve(bundleRoot, `.agents/skills/${name}/SKILL.md`), "utf8");
      expect(text).toContain("(../pragmatic-engineering/SKILL.md)");
    }
    const text = readFileSync(
      resolve(bundleRoot, ".agents/skills/pragmatic-engineering/SKILL.md"),
      "utf8",
    );
    // Structural portability only; scenario review judges the advice, not keyword counts.
    expect(text).not.toMatch(/\/Users\/|epics\/E\d{4}/);
    for (const match of text.matchAll(/\]\((\.\.\/[^)#]+)(?:#([^)]*))?\)/g)) {
      const target = readFileSync(
        resolve(bundleRoot, ".agents/skills/pragmatic-engineering", match[1]),
        "utf8",
      );
      expect(target).not.toBe("");
      if (match[2]) {
        const anchors = [...target.matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) =>
          heading
            .toLowerCase()
            .replace(/[^a-z0-9 -]/g, "")
            .replace(/ /g, "-"),
        );
        expect(anchors, match[1]).toContain(match[2]);
      }
    }
    const native = readFileSync(resolve(bundleRoot, "../src/bundled_skills.rs"), "utf8");
    const context = native.slice(native.indexOf("fn context("), native.indexOf("fn asset_paths"));
    expect(context).not.toContain("pragmatic-engineering");
  });

  it("places intent assessment before stub publication and reconciliation before finalized state", () => {
    const lifecycle = readFileSync(
      resolve(bundleRoot, ".agents/skills/rh-task/task-lifecycle.md"),
      "utf8",
    );
    const create = lifecycle.split("## Create a new task\n")[1].split("\n## ")[0];
    const assessmentAt = create.indexOf("(#intent-first-engineering-formation)");
    expect(assessmentAt).toBeGreaterThan(0);
    expect(assessmentAt).toBeLessThan(create.indexOf("pivan-harness create-task-stub"));
    const finalization = create.split("7. ")[1].split("\n8. ")[0];
    expect(finalization).toMatch(/Before setting.*finalized.*whole-packet reconciliation/);
    expect(create).toContain("### Intent-first engineering formation");
    expect(create).toContain("### Whole-packet reconciliation");
    expect(create).toMatch(
      /Reuse settled advisory decisions; ask again\s+only for a newly evidenced material gap/,
    );
    expect(create).toMatch(
      /Structural verification\s+checks representation, not semantic agreement/,
    );
  });

  it("separates record-only sweeps from explicit ordinary intake without retiring legacy denial", () => {
    const skill = (name: string) =>
      readFileSync(resolve(bundleRoot, `.agents/skills/rh-task/${name}`), "utf8");
    const sweep = skill("task-state.md");
    const capture = sweep.slice(sweep.indexOf("## 0."), sweep.indexOf("## 1."));
    expect(capture).toContain("regardless of severity or recurrence");
    expect(capture).toContain("must not publish a ticket, reserve an ID, modify epic policy");
    expect(capture).toContain("With none, leave any existing file unchanged; do not create one");
    expect(capture).toContain("without creating or modifying that owner");
    expect(capture).not.toContain("create an E0001");
    expect(capture).not.toContain("e0001-proposals.md");
    const lifecycle = skill("task-lifecycle.md");
    expect(lifecycle).toContain("Qualitative improvement layer choice");
    expect(lifecycle).not.toContain("--status proposed");
    expect(skill("SKILL.md")).toContain("Existing `🔵 Proposed` tasks remain non-startable");
    const legacy = skill("e0001-proposals.md");
    expect(legacy).toContain("existing** `🔵 Proposed` records only");
    expect(legacy).not.toContain("create-task-stub");
    expect(readFileSync(resolve(scaffoldRoot, "AGENTS.md"), "utf8")).toContain(
      "no automatic ticket, epic mutation or improvement-approval stop",
    );
  });

  it("keeps installed harness references out of embedded workspace docs", () => {
    expect(ownership.files.some((file) => file.path.startsWith("docs/"))).toBe(false);
  });
});
