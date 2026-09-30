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

  it("separates selected-workspace permissions from standalone repository runbooks", () => {
    const workflow = readFileSync("docs/agent-task-workflow.md", "utf8");
    const readme = readFileSync("README.md", "utf8");
    expect(overview).toContain("agent-task-workflow.md#policy-ownership");
    expect(readme).toContain("docs/agent-task-workflow.md#policy-ownership");
    for (const text of [overview, workflow, readme]) {
      expect(text).toContain("epics/<epic>/epic.md");
      expect(text).not.toMatch(/\/Users\/|file:\/\/|eye1\/pivan-workspace/);
    }
    expect(workflow).toContain("No particular workspace checkout or network lookup");
    expect(workflow).toContain("Do not infer those permissions from a command here");
    expect(workflow).toContain("../SETUP.md#gui-contributor-setup");
    expect(workflow).toContain("release-notes.md#releaseversion-cut-runbook");
    expect(workflow).toContain("scripts/check_workspace_scaffold_drift.py");
    expect(workflow).toContain("task-successors.md");
    expect(workflow).not.toMatch(/operator-approved T(?:0948|1007)/);
    for (const heading of [
      "Routine release exception",
      "Mandatory task path",
      "Scaffold-owned workspace files",
      "Worktree guardrails",
      "Validation",
      "Single-publish PR handoff",
      "Dev app and smoke evidence",
      "Release-note decision",
      "PR and close readiness",
      "Optional chains and session starts",
      "Cleanup pointers",
    ]) {
      expect(workflow).toContain(`\n## ${heading}\n`);
    }
  });

  it("keeps narrow delivery reads separate from infrastructure and release procedures", () => {
    expect(overview).toContain("Validation intro only");
    expect(overview).toContain("through the synchronized validation routing matrix");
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
    expect(intro).toContain("Synchronized validation routing matrix");
    expect(intro).toContain("Targeted local + task-linked hosted CI eligible");
    expect(intro).toContain("Local full still mandatory");
    expect(intro).toContain("pending/unavailable is never green");
    expect(intro).toContain("partial/focused evidence is not a final pass");
    expect(intro).toContain("#isolated-focused-checks-and-failure-recovery");
  });
});
