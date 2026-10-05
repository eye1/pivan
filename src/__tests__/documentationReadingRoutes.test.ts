import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const overviewPath = "docs/pivan-overview.md";
const overview = readFileSync(overviewPath, "utf8");
const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\-\s]/gu, "")
    .replace(/\s/g, "-");

// Navigation contracts, not a snapshot of every sentence or implementation inventory.
describe("task-specific documentation routes", () => {
  it("resolves entry-router document sections and concrete code/test pointers", () => {
    for (const [, target] of overview.matchAll(/\]\(([^)]+)\)/g)) {
      const [file, anchor] = target.split("#");
      const path = resolve(dirname(overviewPath), file);
      expect(existsSync(path), target).toBe(true);
      if (anchor) {
        const text = readFileSync(path, "utf8");
        const anchors = [...text.matchAll(/^#{1,6} (.+)$/gm)].map((match) => slug(match[1]));
        expect(anchors.includes(anchor) || text.includes(`id="${anchor}"`), target).toBe(true);
      }
    }
    for (const [, path] of overview.matchAll(
      /`((?:src\/|src-tauri\/|scripts\/|tooling\/|\.github\/)[^` ]+)`/g,
    )) {
      expect(existsSync(path), path).toBe(true);
    }
  });

  it("keeps narrow delivery reads separate from infrastructure and release procedures", () => {
    expect(overview).toContain("Validation and adaptive examples");
    expect(overview).toContain("#adaptive-validation-and-parallel-worktrees");
    expect(overview).toContain("stop before CI infrastructure reference");
    expect(overview).toContain("Close-time checklist");
    expect(overview).toContain("complete** [release runbook]");
    expect(overview).toContain("including nested commands/signing/publication/lifecycle rules");
    expect(overview).toContain("Explicit existing packet reads remain required");
    expect(overview).toContain("expand to the complete affected guide");
    expect(overview).toContain("not permission to override policy");
  });

  it("preserves discoverable safety triggers before conditional deeper reads", () => {
    for (const requirement of [
      "never UI intent",
      "One state value has one home",
      "Dev native sync is opt-in",
      "full production smoke control is opt-in",
      "Never directly push protected/base branches",
      "Failed/interrupted validation requires bounded diagnosis",
      "Canonical sweep/verifier/finalizer",
      "no app launch/quit/restart/install",
      "Register task-linked hosted CI",
    ])
      expect(overview).toContain(requirement);
    const workflow = readFileSync("docs/agent-task-workflow.md", "utf8");
    const intro = workflow.split("## Validation\n")[1].split("### CI infrastructure reference")[0];
    expect(intro).toContain("npm run ci:local-full");
    expect(intro).toContain("partial/focused evidence is not a final pass of that profile");
    expect(intro).toContain("Synchronization alone is not a reason for a full rerun");
    expect(intro).toContain("Explicit full-profile and local-only/platform/build/artifact");
    expect(intro).toContain("#isolated-focused-checks-and-failure-recovery");
  });
});
