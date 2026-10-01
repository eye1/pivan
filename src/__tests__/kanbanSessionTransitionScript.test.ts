import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { makeKanbanMetadata } from "./factories";

const scriptPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../scripts/kanban_session_transition.py",
);
function fixtureTask() {
  const root = mkdtempSync(join(tmpdir(), "pivan-v3-transition-"));
  const task = join(root, "epics", "E9999-fixture", "T0999-fixture");
  mkdirSync(task, { recursive: true });
  writeFileSync(join(root, "AGENTS.md"), "# rules\n");
  writeFileSync(join(root, "README.md"), "# workspace\n");
  writeFileSync(join(task, "checklist.md"), "## Status: 🟡 In progress\n");
  const metadata = makeKanbanMetadata({
    schemaVersion: 3,
    phaseDeclaredAt: null,
    substate: "Working",
    repositories: [],
    localValidation: { version: 2, legacyFailure: null, requirements: [], observations: [] },
  });
  writeFileSync(join(task, "kanban.json"), JSON.stringify(metadata));
  return { task, path: join(task, "kanban.json"), metadata };
}
function invoke(task: string, ...args: string[]) {
  return spawnSync(
    "python3",
    [
      scriptPath,
      task,
      "--next-action",
      "Continue.",
      "--evidence",
      "Observed phase facts.",
      "--timestamp",
      "2026-06-08T19:10:00Z",
      ...args,
    ],
    { encoding: "utf8" },
  );
}

describe("kanban_session_transition.py current-profile transport", () => {
  it("declares implementation without inventing native first-start or a scheduler", () => {
    const { task, path } = fixtureTask();
    const result = invoke(task, "--phase", "implementation");
    expect(result.status, result.stderr).toBe(0);
    const content = JSON.parse(readFileSync(path, "utf8"));
    expect(result.stdout).toContain("Implementation -> Implementation / Working");
    expect(content.currentLane).toBe("Coding");
    expect(content.phaseDeclaredAt).toBe("2026-06-08T19:10:00Z");
    expect(content.implementationStartedAt).toBeUndefined();
    expect(content.scheduler).toBeNull();
    expect(content.transitions).toEqual([]);
  });
  it("updates typed phase/history and repository metadata without changing worker facts", () => {
    const { task, path, metadata } = fixtureTask();
    const result = invoke(
      task,
      "--phase",
      "qa",
      "--repo",
      "fixture",
      "--base-branch",
      "main",
      "--feature-branch",
      "task-fixture",
    );
    expect(result.status, result.stderr).toBe(0);
    const content = JSON.parse(readFileSync(path, "utf8"));
    expect(content.currentLane).toBe("QA");
    expect(content.substate).toBe("Working");
    expect(content.scheduler).toEqual(metadata.scheduler);
    expect(content.localValidation).toEqual(metadata.localValidation);
    expect(content.repositories).toEqual([
      {
        name: "fixture",
        baseBranch: "main",
        featureBranch: "task-fixture",
        deployTarget: null,
        pullRequests: [],
      },
    ]);
    expect(content.transitions).toEqual([
      {
        at: "2026-06-08T19:10:00Z",
        phase: "qa",
        fromLane: "Coding",
        toLane: "QA",
        reason: "Explicit task phase declaration",
        evidence: "Observed phase facts.",
        nextAction: "Continue.",
      },
    ]);
  });
  it("done without actual delivery proof refuses rather than synthesizing succeeded/evidence-pending", () => {
    const { task, path } = fixtureTask();
    const before = readFileSync(path, "utf8");
    const checklist = readFileSync(join(task, "checklist.md"), "utf8");
    const result = invoke(task, "--phase", "done");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Delivery declaration refused");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(readFileSync(join(task, "checklist.md"), "utf8")).toBe(checklist);
  });
  it("refuses all custom worker tuples without mutation", () => {
    const { task, path } = fixtureTask();
    const before = readFileSync(path, "utf8");
    for (const args of [
      [],
      ["--lane", "Done", "--substate", "Complete", "--run-state", "succeeded"],
    ]) {
      const result = invoke(task, ...args);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("legacy lane/substate/run-state execution is removed");
      expect(readFileSync(path, "utf8")).toBe(before);
    }
  });
  it.each([1, 2] as const)(
    "historical schema%s is readable data, not transition authority",
    (schemaVersion) => {
      const { task, path } = fixtureTask();
      const historical = makeKanbanMetadata({ schemaVersion });
      if (schemaVersion === 2)
        historical.localValidation = {
          version: 1,
          legacyFailure: null,
          requirements: [],
          observations: [],
        };
      writeFileSync(path, JSON.stringify(historical));
      const before = readFileSync(path, "utf8");
      const result = invoke(task, "--phase", "implementation");
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("Historical task profiles are read-only");
      expect(readFileSync(path, "utf8")).toBe(before);
    },
  );
});
