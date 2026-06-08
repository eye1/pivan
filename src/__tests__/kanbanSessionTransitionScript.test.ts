import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scriptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../scripts/kanban_session_transition.py",
);

function writeFixtureKanban(dir: string) {
  const kanbanPath = join(dir, "kanban.md");
  writeFileSync(
    kanbanPath,
    `# Kanban Metadata — T204 demo

## Mode

**Type:** Dispatcher-managed
**Last updated:** 2026-06-08 19:00

## Lane

**Current lane:** Coding
**Substate:** Running

## Repo/branch/PR

**Repo(s):** pending

## Handoff

**Next action:** Implement.
**Evidence:** started

## Scheduler

**Run state:** running
**Run ID:** workflow-1
**Last heartbeat:** 2026-06-08 19:00
**Last outcome:** started

## Transitions
`,
  );
  return kanbanPath;
}

describe("kanban_session_transition.py", () => {
  it("updates parser-compatible one-session phase fields and transition history", () => {
    const dir = mkdtempSync(join(tmpdir(), "repohub-kanban-transition-"));
    const kanbanPath = writeFixtureKanban(dir);

    execFileSync("python3", [
      scriptPath,
      dir,
      "--phase",
      "qa",
      "--next-action",
      "Run focused and full validation.",
      "--evidence",
      "Implementation complete; validation started.",
      "--repo",
      "repos/repohub-gui",
      "--base-branch",
      "origin/main",
      "--feature-branch",
      "t204-kanban-session-flow-transitions",
      "--timestamp",
      "2026-06-08 19:12",
    ]);

    const content = readFileSync(kanbanPath, "utf8");
    expect(content).toContain("**Current lane:** QA");
    expect(content).toContain("**Substate:** Running");
    expect(content).toContain("**Run state:** running");
    expect(content).toContain("**Last heartbeat:** 2026-06-08 19:12");
    expect(content).toContain("**Repo(s):** repos/repohub-gui");
    expect(content).toContain("**Feature branch:** t204-kanban-session-flow-transitions");
    expect(content).toContain(
      "- 2026-06-08 19:12 — Coding → QA — Implementation complete; validation started.",
    );
  });

  it("rejects explicit transitions with missing lane/substate/run-state fields", () => {
    const dir = mkdtempSync(join(tmpdir(), "repohub-kanban-transition-invalid-"));
    writeFixtureKanban(dir);

    const result = spawnSync(
      "python3",
      [scriptPath, dir, "--next-action", "Continue.", "--evidence", "No phase preset."],
      { encoding: "utf8" },
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("missing required transition field");
  });
});
