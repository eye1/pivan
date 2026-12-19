import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scaffoldRoot = resolve(__dirname, "../../src-tauri/workspace-scaffold");
const bundleRoot = resolve(__dirname, "../../src-tauri/harness-skills");
const ownership = JSON.parse(
  readFileSync(resolve(scaffoldRoot, "scaffold-ownership.json"), "utf8"),
) as { files: Array<{ path: string; ownership: string }> };

describe("app-owned harness skill packaging", () => {
  it("accepts only current, complete app-supplied baseline files and keeps the read fallback", () => {
    const agents = readFileSync(resolve(scaffoldRoot, "AGENTS.md"), "utf8");
    const readRule = agents.split("- **Baseline reads:**")[1].split("\n")[0];
    for (const file of ["task/SKILL.md", "task/task-state.md", "task/kanban-stages.md"]) {
      expect(readRule).toContain(file);
    }
    expect(readRule).toContain("with the read tool");
    expect(readRule).toContain("Complete, current app-supplied copies of these three files");
    expect(readRule).toContain("a listing or preload claim alone does not");
    expect(agents).toMatch(
      /read the workspace `\.agents\/skills\/plugins\.json`.*in registry order/,
    );
    for (const legacy of ["rh-epic", "rh-gh-git", "rh-resolve-conflicts", "rh-task"]) {
      expect(agents).not.toContain(legacy);
    }
    const reuse = readFileSync(resolve(bundleRoot, ".agents/skills/task/SKILL.md"), "utf8")
      .split("## Reusing loaded guidance")[1]
      .split("\n## ")[0];
    expect(reuse).toMatch(/The app-supplied `AGENTS\.md` in project context\s+counts as read/);
    expect(reuse).toMatch(
      /Read the advertised\s+file if its content is absent, partial, summarized, changed or uncertain/,
    );
    expect(reuse).toMatch(
      /Plugin reads, action-specific helpers, fresh task state, current controls and sweeps\s+still apply/,
    );
  });

  it("routes CLI command help on demand without a manual startup step", () => {
    const agents = readFileSync(resolve(scaffoldRoot, "AGENTS.md"), "utf8");
    const commandChoice = readFileSync(
      resolve(bundleRoot, ".agents/skills/task/task-execution.md"),
      "utf8",
    ).split("## Task selection and activation")[0];
    expect(agents).toContain("task-execution.md#task-command-choice");
    expect(agents).not.toContain("pivan-harness --help");
    expect(commandChoice).toContain("`pivan-harness <command> --help`");
    expect(commandChoice).not.toMatch(
      /once at session start|before choosing operational commands/i,
    );
  });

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

  it("routes engineering judgment through relative skill links, not startup context", () => {
    for (const name of ["clean-code", "delivery-engineering"]) {
      const text = readFileSync(resolve(bundleRoot, `.agents/skills/${name}/SKILL.md`), "utf8");
      expect(text).toContain("(../pragmatic-engineering/SKILL.md)");
    }
    const text = readFileSync(
      resolve(bundleRoot, ".agents/skills/pragmatic-engineering/SKILL.md"),
      "utf8",
    );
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

  it("routes CI design conditionally through its owners without a startup preload", () => {
    for (const name of ["delivery-engineering", "epic", "task"]) {
      const text = readFileSync(resolve(bundleRoot, `.agents/skills/${name}/SKILL.md`), "utf8");
      expect(text).toContain("(../ci-design/SKILL.md)");
      expect(text).toMatch(/establishing or materially changing CI/);
      expect(text).toMatch(/[Oo]rdinary (execution|runs)/);
    }
    const ci = readFileSync(resolve(bundleRoot, ".agents/skills/ci-design/SKILL.md"), "utf8");
    expect(ci).not.toMatch(/\/Users\/|epics\/E\d{4}|repos\.(md|json)/);
    for (const match of ci.matchAll(/\]\((\.\.\/[^)#]+)(?:#([^)]*))?\)/g)) {
      const target = readFileSync(
        resolve(bundleRoot, ".agents/skills/ci-design", match[1]),
        "utf8",
      );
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
    expect(context).not.toContain("ci-design");
  });

  it("states budgets as review prompts that a repository's own size check makes binding", () => {
    const text = readFileSync(resolve(bundleRoot, ".agents/skills/documentation/SKILL.md"), "utf8");
    expect(text).toContain("Budgets are review prompts unless the repository enforces them.");
    expect(text).toContain("may rewrite documents to meet a budget");
    expect(text).not.toContain("review prompts, not gates");
  });

  it("routes documentation guidance through its consumers without a startup preload", () => {
    const read = (path: string) =>
      readFileSync(resolve(bundleRoot, ".agents/skills", path), "utf8");
    for (const consumer of ["task/SKILL.md", "task/task-create.md"]) {
      expect(read(consumer), consumer).toContain("(../documentation/SKILL.md");
    }
    const text = read("documentation/SKILL.md");
    expect(text).not.toMatch(/\/Users\/|epics\/E\d{4}/);
    expect(read("task/task-create.md")).not.toContain("Execution outcome and guardrails");
    for (const match of text.matchAll(/\]\((\.\.\/[^)#]+)(?:#([^)]*))?\)/g)) {
      const target = readFileSync(
        resolve(bundleRoot, ".agents/skills/documentation", match[1]),
        "utf8",
      );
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
    expect(context).not.toContain("documentation");
  });

  it("keeps UI design guidance general, deferring to repository guidance and smoke evidence", () => {
    const text = readFileSync(resolve(bundleRoot, ".agents/skills/ui-design/SKILL.md"), "utf8");
    expect(text).not.toMatch(/\/Users\/|epics\/E\d{4}|Pivan/);
    expect(text).toContain("repository's own UI guidance");
    expect(text).toMatch(/4\.5:1/);
    expect(text).toContain("could not be checked visually");
    const links = [...text.matchAll(/\]\((\.\.\/[^)#]+)(?:#([^)]*))?\)/g)];
    expect(links.map(([, path]) => path)).toContain("../smoke-testing/SKILL.md");
    for (const [, path, anchor] of links) {
      const target = readFileSync(resolve(bundleRoot, ".agents/skills/ui-design", path), "utf8");
      if (anchor) {
        const anchors = [...target.matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) =>
          heading
            .toLowerCase()
            .replace(/[^a-z0-9 -]/g, "")
            .replace(/ /g, "-"),
        );
        expect(anchors, path).toContain(anchor);
      }
    }
    const native = readFileSync(resolve(bundleRoot, "../src/bundled_skills.rs"), "utf8");
    const context = native.slice(native.indexOf("fn context("), native.indexOf("fn asset_paths"));
    expect(context).not.toContain("ui-design");
  });

  it("bundles disposable placement guidance for toolchains and staged apps", () => {
    const path = resolve(bundleRoot, ".agents/skills/task/task-execution.md");
    const placement = readFileSync(path, "utf8")
      .split("## Shared smoke and resource placement\n")[1]
      .split("\n## ")[0];
    expect(placement).toMatch(/compact logs[^.]*`evidence\/`/);
    expect(placement).toMatch(
      /toolchain homes \(`CARGO_HOME`, Python venvs, package caches\), staged app or binary copies[^.]*`disposable\/`/,
    );
  });

  it("resolves task-entry routes to the packaged execution helper", () => {
    const taskRoot = resolve(bundleRoot, ".agents/skills/task");
    const entry = readFileSync(resolve(taskRoot, "SKILL.md"), "utf8");
    const helper = readFileSync(resolve(taskRoot, "task-execution.md"), "utf8");
    const routes = [...entry.matchAll(/\]\(task-execution\.md#([^)]*)\)/g)];
    const anchors = [...helper.matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) =>
      heading
        .toLowerCase()
        .replace(/[^a-z0-9 -]/g, "")
        .replace(/ /g, "-"),
    );
    expect(routes.length).toBeGreaterThan(0);
    for (const [, anchor] of routes) {
      expect(anchors).toContain(anchor);
    }
    expect(entry).toContain("## Unified run contract");
    expect(entry).toContain("### Delivery before agent completion");
    expect(helper).not.toContain("## Unified run contract");
    expect(helper).not.toContain("### Delivery before agent completion");
  });

  it("places intent assessment before stub publication and reconciliation before finalized state", () => {
    const creation = readFileSync(
      resolve(bundleRoot, ".agents/skills/task/task-create.md"),
      "utf8",
    );
    const create = creation.split("## Create a new task\n")[1].split("\n## ")[0];
    const assessmentAt = create.indexOf("(#intent-first-engineering-formation)");
    expect(assessmentAt).toBeGreaterThan(0);
    expect(assessmentAt).toBeLessThan(create.indexOf("pivan-harness create-task-stub"));
    const reconcileAt = create.indexOf("(#whole-packet-reconciliation)");
    expect(reconcileAt).toBeGreaterThan(0);
    expect(reconcileAt).toBeLessThan(create.indexOf("**Task creation state:** finalized"));
    expect(create).toContain("### Intent-first engineering formation");
    expect(create).toContain("### Whole-packet reconciliation");
  });

  it("keeps friction sweeps record-only and removes the retired Proposed helper", () => {
    const skill = (name: string) =>
      readFileSync(resolve(bundleRoot, `.agents/skills/task/${name}`), "utf8");
    const sweep = skill("task-state.md");
    const capture = sweep.slice(sweep.indexOf("## 0."), sweep.indexOf("## 1."));
    expect(capture).toContain("must not publish a ticket, reserve an ID, modify epic policy");
    expect(skill("task-lifecycle.md")).not.toContain("--status proposed");
    expect(skill("task-create.md")).not.toContain("--status proposed");
    expect(existsSync(resolve(bundleRoot, ".agents/skills/task/e0001-proposals.md"))).toBe(false);
  });

  it("keeps installed harness references out of embedded workspace docs", () => {
    expect(ownership.files.some((file) => file.path.startsWith("docs/"))).toBe(false);
  });
});
