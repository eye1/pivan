import { describe, expect, it } from "vitest";
import { localHarnessCheckSummary } from "../features/monitoring/domain/localHarnessCheckSummary";
import { describeWorkspaceCiIndicator } from "../features/monitoring/domain/workspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../shared/monitoring";

const path =
  "/Users/eye1/work/pivan-workspace/epics/E0007-ai-garmin-connect-trainer/T0186-separate-dashboard-features-document-boundaries";
const diagnostic = `ERROR: ${path}/kanban.json: unsafe active task lock at ${path}/.lock: owner=eye1, started=2026-09-19T12:53:16Z, status=🔴 Blocked, lane=Review/PR, substate=Validation failed, runState=failed`;
function record(error: string | null = diagnostic): WorkspaceCiMonitorRecord {
  return {
    source: "local-harness",
    repository: null,
    branch: "selected workspace",
    state: "failed",
    summary: "Local harness checks failed: Harness validation",
    checkedAt: "2026-09-20T08:19:25Z",
    runId: null,
    runName: "Local harness checks",
    runUrl: null,
    headSha: null,
    failingChecks: [
      { name: "Harness validation", status: "completed", conclusion: "failure", detailsUrl: null },
    ],
    pendingChecks: [],
    error,
  };
}

describe("local Check summary", () => {
  it("explains the supplied running task and Done lane mismatch without exposing paths", () => {
    const taskPath = "/synthetic/workspace/epics/E0007-trainer/T0335-long-task-slug";
    const error = `INDEX audit passed\nwarnings: 0\nERROR: ${taskPath}/kanban.json: unsafe active task lock at ${taskPath}/.lock: owner=eye1, started=2026-11-16T08:54:14Z, status=🟡 In progress, lane=Done, substate=Complete, runState=running`;
    const snapshot = record(error);
    const before = structuredClone(snapshot);
    const view = describeWorkspaceCiIndicator(snapshot);
    expect(view.localSummary).toContain("E0007/T0335");
    expect(view.localSummary).toMatch(/Done.*Complete.*In progress.*running/i);
    expect(view.tooltip).toBe(view.localSummary);
    expect(view.ariaLabel).toContain(view.localSummary);
    expect(view.tooltip).not.toContain(taskPath);
    expect(snapshot).toEqual(before);
  });
  it("extracts reason and task before bounding long paths without claiming safe recovery", () => {
    const expected = "E0007/T0186 — Task lock remains on a blocked task (run failed).";
    expect(localHarnessCheckSummary(record())).toBe(expected);
    expect(
      localHarnessCheckSummary(
        record(diagnostic.replace(/\/Users\/eye1/g, `/Users/${"long".repeat(300)}`)),
      ),
    ).toBe(expected);
  });

  it("keeps the raw snapshot separate from compact Copy", () => {
    const source = record();
    const view = describeWorkspaceCiIndicator(source);
    expect(source.error).toBe(diagnostic);
    expect(view.tooltip).toBe(view.localSummary);
    expect(view.tooltip).not.toContain(path);
    expect(view.localSummary).not.toContain(path);
    expect(view.visible).toBe(true);
    expect(view.repairTarget).not.toBeNull();
  });

  it("prioritizes explicit failures over successful repair preambles and reports additional diagnostics", () => {
    const error = `✅ repaired generated progress\n${diagnostic}\nERROR: epics/E0005-pivan/T0950/checklist.md: missing status`;
    expect(localHarnessCheckSummary(record(error))).toBe(
      "E0007/T0186 — Task lock remains on a blocked task (run failed). 1 additional failing diagnostic.",
    );
    expect(describeWorkspaceCiIndicator(record(error)).tooltip).not.toContain(path);
  });

  it.each([null, "", "   "])("handles absent diagnostics (%s) honestly", (error) => {
    expect(localHarnessCheckSummary(record(error))).toBe(
      "No diagnostic captured in the Check snapshot.",
    );
  });

  it.each([
    "unfamiliar output",
    "ERROR: malformed /E0007-not-a-task/ path",
    "✅ INDEX audit clean",
  ])("does not invent identity or a specific reason for %s", (error) => {
    expect(localHarnessCheckSummary(record(error))).toBe(
      "Validation reported a failure; the cause is unavailable.",
    );
    expect(describeWorkspaceCiIndicator(record(error)).tooltip).not.toContain(error);
  });

  it("does not attribute ambiguous paths to one task or infer blocked state from unrelated prose", () => {
    expect(
      localHarnessCheckSummary(record("ERROR: epics/E0005/T0123 and epics/E0007/T0186 mismatch")),
    ).not.toMatch(/^E\d/);
    expect(
      localHarnessCheckSummary(
        record(diagnostic.replace("status=🔴 Blocked", "status=🟡 In progress")),
      ),
    ).toBe("E0007/T0186 — Task lock remains after a failed run.");
    expect(
      localHarnessCheckSummary(
        record(
          diagnostic
            .replace("status=🔴 Blocked", "status=unknown")
            .replace("runState=failed", "runState=unknown"),
        ),
      ),
    ).toBe("E0007/T0186 — Task lock is not valid for the recorded task state.");
  });

  it("does not promote warning-only unsafe-lock prose into a failing task summary", () => {
    const warning =
      "WARN: epics/E0005/T1394: unsafe active task lock at /task/.lock: status=✅ Done";
    expect(localHarnessCheckSummary(record(`${warning}\nwarnings: 1`))).toBe(
      "No non-warning diagnostic detail captured in the Check snapshot.",
    );
    expect(
      localHarnessCheckSummary(record(`${warning}\nHarness validation failed:\n- T1426: R10`)),
    ).toBe("Validation reported a failure; the cause is unavailable.");
    expect(localHarnessCheckSummary(record(`${warning}\n${diagnostic}`))).toBe(
      "E0007/T0186 — Task lock remains on a blocked task (run failed).",
    );
  });

  it("keeps unavailable and non-local presentations distinct", () => {
    expect(localHarnessCheckSummary({ ...record("unfamiliar"), state: "unavailable" })).toContain(
      "Check could not complete",
    );
    expect(
      describeWorkspaceCiIndicator({ ...record(), source: "harness-control" }).localSummary,
    ).toBeNull();
  });
});
