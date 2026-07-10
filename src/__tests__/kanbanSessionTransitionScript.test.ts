import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scriptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../scripts/kanban_session_transition.py",
);

function writeFixtureKanban(dir: string) {
  const kanbanPath = join(dir, "kanban.json");
  writeFileSync(
    kanbanPath,
    `${JSON.stringify(
      {
        modeType: "Dispatcher-managed",
        lastUpdated: "2026-06-08 19:00",
        currentLane: "Coding",
        substate: "Running",
        repos: ["pending"],
        handoffNextAction: "Implement.",
        handoffEvidence: "started",
        scheduler: {
          runState: "running",
          runId: "workflow-1",
          lastHeartbeat: "2026-06-08 19:00",
          lastOutcome: "started",
        },
        transitions: [],
        warnings: [],
      },
      null,
      2,
    )}\n`,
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

    const content = JSON.parse(readFileSync(kanbanPath, "utf8"));
    expect(content.currentLane).toBe("QA");
    expect(content.substate).toBe("Running");
    expect(content.scheduler.runState).toBe("running");
    expect(content.scheduler.lastHeartbeat).toBe("2026-06-08 19:12");
    expect(content.repos).toEqual(["repos/repohub-gui"]);
    expect(content.featureBranch).toBe("t204-kanban-session-flow-transitions");
    expect(content.transitions).toContainEqual({
      raw: "2026-06-08 19:12 — Coding → QA — Implementation complete; validation started.",
    });
  });

  it("maps done to evidence-pending until the finalizer normalizes Complete", () => {
    const root = mkdtempSync(join(tmpdir(), "repohub-kanban-transition-done-"));
    const workspace = join(root, "workspace");
    const dir = join(workspace, "epics", "E9999-fixture", "T999-fixture", "v1");
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(workspace, "scripts", "agent"), { recursive: true });
    writeFileSync(
      join(workspace, "scripts", "agent", "rh-sync-progress.py"),
      "#!/usr/bin/env python3\n",
    );
    const kanbanPath = writeFixtureKanban(dir);

    execFileSync("python3", [
      scriptPath,
      dir,
      "--phase",
      "done",
      "--next-action",
      "Run finalization.",
      "--evidence",
      "Merged PR evidence is recorded.",
    ]);

    const content = JSON.parse(readFileSync(kanbanPath, "utf8"));
    expect(content.currentLane).toBe("Done");
    expect(content.substate).toBe("Done evidence pending");
    expect(content.scheduler.runState).toBe("succeeded");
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
