import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const scriptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../tools/pivan-harness/runtime/agent/kanban_transition.py",
);

function isolatedFixtureEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("PIVAN_") && key !== "PIVAN_HARNESS_PYTHON") delete env[key];
  }
  delete env.BASH_ENV;
  delete env.ENV;
  return env;
}

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempFixture(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function fixtureTask(prefix: string) {
  const root = tempFixture(prefix);
  const task = join(root, "epics", "E9999-fixture", "T0999-fixture");
  mkdirSync(task, { recursive: true });
  writeFileSync(join(root, "AGENTS.md"), "# rules\n");
  writeFileSync(join(root, "README.md"), "# workspace\n");
  writeFileSync(join(task, "checklist.md"), "## Status: 🟡 In progress\n");
  return task;
}

function writeFixtureKanban(dir: string) {
  const kanbanPath = join(dir, "kanban.json");
  writeFileSync(
    kanbanPath,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        classification: { workType: "test", area: "kanban" },
        modeType: "Dispatcher-managed",
        autonomyLevel: "A3",
        ownerSession: null,
        lastUpdated: "2026-06-08T19:00:00Z",
        allowedActions: [],
        forbiddenActions: [],
        timeBudget: null,
        stopConditions: [],
        lanePersona: null,
        hitlGates: { qaManualSmoke: false, reviewPr: false },
        currentLane: "Coding",
        substate: "Running",
        returnCount: 0,
        targetReturnLane: null,
        repositories: [],
        guardrails: [],
        handoffNextAction: "Implement.",
        handoffResumePrompt: null,
        handoffEvidence: "started",
        transitions: [],
        pushback: null,
        scheduler: {
          runState: "running",
          runId: "workflow-1",
          attempt: 1,
          controller: "test",
          taskPath: "/ws/task",
          version: null,
          piSession: null,
          piSessionName: null,
          piSessionPath: null,
          continuationOf: null,
          executionModel: null,
          sessionCostUsd: null,
          started: "2026-06-08T19:00:00Z",
          deadline: null,
          lastHeartbeat: "2026-06-08T19:00:00Z",
          pauseRequested: null,
          stopRequested: null,
          stopReason: null,
          lastOutcome: "started",
        },
        warnings: [],
        historicalExecutionEvidence: [],
      },
      null,
      2,
    )}\n`,
  );
  return kanbanPath;
}

describe("kanban_transition.py", () => {
  it("accepts implementation as the preferred display phase alias while writing Coding", () => {
    const dir = fixtureTask("pivan-kanban-transition-implementation-");
    const kanbanPath = writeFixtureKanban(dir);

    const output = execFileSync(
      "python3",
      [
        scriptPath,
        dir,
        "--phase",
        "implementation",
        "--next-action",
        "Continue implementation.",
        "--evidence",
        "Implementation is active.",
        "--timestamp",
        "2026-06-08T19:10:00Z",
      ],
      { env: isolatedFixtureEnv() },
    ).toString();

    const content = JSON.parse(readFileSync(kanbanPath, "utf8"));
    expect(output).toContain("Implementation -> Implementation / Running (running)");
    expect(content.currentLane).toBe("Coding");
    expect(content.implementationStartedAt).toBe("2026-06-08T19:10:00Z");
    expect(content.transitions.at(-1)).toMatchObject({
      phase: "implementation",
      fromLane: "Coding",
      toLane: "Coding",
      reason: "Implementation is active.",
    });
  });

  it("updates parser-compatible one-session phase fields and transition history", () => {
    const dir = fixtureTask("pivan-kanban-transition-");
    const kanbanPath = writeFixtureKanban(dir);

    execFileSync(
      "python3",
      [
        scriptPath,
        dir,
        "--phase",
        "qa",
        "--next-action",
        "Run focused and full validation.",
        "--evidence",
        "Implementation complete; validation started.",
        "--repo",
        "repohub-gui",
        "--base-branch",
        "origin/main",
        "--feature-branch",
        "t0204-kanban-session-flow-transitions",
        "--timestamp",
        "2026-06-08 19:12",
      ],
      { env: isolatedFixtureEnv() },
    );

    const content = JSON.parse(readFileSync(kanbanPath, "utf8"));
    expect(content.currentLane).toBe("QA");
    expect(content.substate).toBe("Running");
    expect(content.scheduler.runState).toBe("running");
    expect(content.scheduler.lastHeartbeat).toBe("2026-06-08T19:12:00Z");
    expect(content.repositories).toEqual([
      {
        name: "repohub-gui",
        baseBranch: "origin/main",
        featureBranch: "t0204-kanban-session-flow-transitions",
        deployTarget: null,
        pullRequests: [],
      },
    ]);
    expect(content.transitions).toContainEqual({
      at: "2026-06-08T19:12:00Z",
      phase: "qa",
      fromLane: "Coding",
      toLane: "QA",
      reason: "Implementation complete; validation started.",
    });
  });

  it("preserves stage with done evidence-pending until the finalizer normalizes Complete", () => {
    const root = tempFixture("pivan-kanban-transition-done-");
    const workspace = join(root, "workspace");
    const dir = join(workspace, "epics", "E9999-fixture", "T0999-fixture", "v1");
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(workspace, ".agents", "skills"), { recursive: true });
    writeFileSync(join(workspace, "AGENTS.md"), "# rules\n");
    writeFileSync(join(workspace, "README.md"), "# workspace\n");
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "pivan-harness"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const kanbanPath = writeFixtureKanban(dir);

    execFileSync(
      "python3",
      [
        scriptPath,
        dir,
        "--phase",
        "done",
        "--next-action",
        "Run finalization.",
        "--evidence",
        "Merged PR evidence is recorded.",
      ],
      { env: { ...isolatedFixtureEnv(), PATH: `${bin}:${process.env.PATH ?? ""}` } },
    );

    const content = JSON.parse(readFileSync(kanbanPath, "utf8"));
    expect(content.currentLane).toBe("Coding");
    expect(content.substate).toBe("Done evidence pending");
    expect(content.scheduler.runState).toBe("succeeded");
  });

  it("rejects explicit transitions with missing lane/substate/run-state fields", () => {
    const dir = fixtureTask("pivan-kanban-transition-invalid-");
    writeFixtureKanban(dir);

    const result = spawnSync(
      "python3",
      [scriptPath, dir, "--next-action", "Continue.", "--evidence", "No phase preset."],
      { encoding: "utf8", env: isolatedFixtureEnv() },
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("missing required transition field");
  });
});
