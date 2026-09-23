import { describe, expect, it } from "vitest";
import { describeWorkspaceCiIndicator } from "../features/monitoring/domain/workspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../shared/monitoring";

function record(overrides: Partial<WorkspaceCiMonitorRecord> = {}): WorkspaceCiMonitorRecord {
  return {
    source: "local-harness",
    repository: null,
    branch: "selected workspace",
    state: "passed",
    summary: "Local harness check passed: harness validation",
    checkedAt: "2026-06-19T00:01:00Z",
    runId: null,
    runName: "Local harness checks",
    runUrl: null,
    headSha: null,
    failingChecks: [],
    pendingChecks: [],
    error: null,
    ...overrides,
  };
}

describe("describeWorkspaceCiIndicator", () => {
  it.each([
    ["passed", { state: "passed", summary: "Local harness check passed" }],
    [
      "pending",
      {
        state: "pending",
        summary: "Local harness checks running",
        pendingChecks: [
          { name: "Harness validation", status: "in_progress", conclusion: null, detailsUrl: null },
        ],
      },
    ],
    ["unknown", { state: "unknown", summary: "Local harness check status unknown" }],
    ["missing", null],
  ])("hides routine local harness %s state", (_label, overrides) => {
    const view = describeWorkspaceCiIndicator(
      overrides === null ? null : record(overrides as Partial<WorkspaceCiMonitorRecord>),
    );

    expect(view.visible).toBe(false);
    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.repairTarget).toBeNull();
  });

  it("keeps mixed generated-progress and root-layout failures visible and repairable", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        failingChecks: [
          {
            name: "Harness validation",
            status: "completed",
            conclusion: "failure",
            detailsUrl: null,
          },
        ],
        error: [
          "Repairing generated progress summaries before strict harness validation...",
          "ERROR: /workspace/epics/E0007/INDEX.md: canonical task table not found",
        ].join("\n"),
      }),
    );

    expect(view.visible).toBe(true);
    expect(view.label).toBe("CI !");
    expect(view.tone).toBe("danger");
    expect(view.clickable).toBe(true);
    expect(view.repairTarget).toEqual({
      kind: "local-harness-repair",
      label: "Start local harness Check repair session",
    });
    expect(view.tooltip).toContain(
      "Category: actionable failure · local-check-root-layout-runtime-skew",
    );
    expect(view.tooltip).toContain("Update or reinstall the bundled Pivan harness runtime");
  });

  it("hides recoverable scratch local harness failures from the toolbar without repair", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        failingChecks: [
          {
            name: "Harness validation",
            status: "completed",
            conclusion: "failure",
            detailsUrl: null,
          },
        ],
        error:
          "ERROR: /workspace/epics/E0007/T0001/tmp/smoke-workspace/epics/E0007/T0999/kanban.json: repositories[0] schema drift: missing=[], extra=['worktree']",
      }),
    );

    expect(view.visible).toBe(false);
    expect(view.label).not.toBe("CI ⚠");
    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).toContain("Category: ignored scratch · scratch-kanban-schema-drift");
    expect(view.tooltip).toContain("Ignore task-local scratch/smoke kanban state");
  });

  it("hides active task lock local harness failures from the toolbar without repair", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        failingChecks: [
          {
            name: "Harness validation",
            status: "completed",
            conclusion: "failure",
            detailsUrl: null,
          },
        ],
        error:
          "WARN: /workspace/epics/E0007/T0583/kanban.json: active-task-lock-warning: E0007/T0583 owner=tester status=🟡 In progress lane=Implementation substate=Running runState=running",
      }),
    );

    expect(view.visible).toBe(false);
    expect(view.label).not.toBe("CI ⚠");
    expect(view.clickable).toBe(false);
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).toContain("Category: recoverable warning · active-task-lock-warning");
    expect(view.tooltip).toContain("normal in-flight Kanban task activity");
  });

  it("hides stale installed local-check runtime diagnostics from the toolbar without repair", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        error:
          "Harness validation exited with 2: rh-validate-harness.py: error: unrecognized arguments: --local-check-noise-policy",
      }),
    );

    expect(view.visible).toBe(false);
    expect(view.label).not.toBe("CI ⚠");
    expect(view.clickable).toBe(false);
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).toContain("local-check-runtime-skew");
    expect(view.tooltip).toContain("Update or reinstall the bundled Pivan harness runtime");
  });

  it.each([
    [
      "repaired generated progress",
      "generated progress repair completed: fixed generated progress before continuing",
      "generated-progress-repaired",
    ],
    [
      "active schema drift metadata",
      "Local-check active warning-only metadata: terminal validation remains strict; repositories[0].worktreePath is ignored while active",
      "active-kanban-warning-only-metadata",
    ],
    [
      "scheduler unavailable",
      "Local Check request unavailable: scheduler is not running yet",
      "scheduler-request-unavailable",
    ],
  ])("hides non-actionable local Check %s from the toolbar", (_label, diagnostic, signature) => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: diagnostic.includes("scheduler") ? "unavailable" : "failed",
        summary: "Local harness checks failed: Harness validation",
        error: diagnostic,
      }),
    );

    expect(view.visible).toBe(false);
    expect(view.label).not.toBe("CI ⚠");
    expect(view.clickable).toBe(false);
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).toContain(signature);
  });

  it("separates compact local presentation from complete technical evidence", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        failingChecks: [
          {
            name: "Harness validation",
            status: "completed",
            conclusion: "failure",
            detailsUrl: null,
          },
        ],
        error:
          "Harness validation exited with 1: validation failed\nVerbose command output line that belongs in the repair prompt rather than the toolbar tooltip",
      }),
    );

    expect(view.visible).toBe(true);
    expect(view.label).toBe("CI !");
    expect(view.tone).toBe("danger");
    expect(view.ariaLabel).toContain("Local harness Check failed");
    expect(view.clickable).toBe(true);
    expect(view.repairTarget).toEqual({
      kind: "local-harness-repair",
      label: "Start local harness Check repair session",
    });
    expect(view.tooltip).toContain("Local harness Check failed");
    expect(view.tooltip).toContain("Category: actionable failure · local-check-failure");
    expect(view.tooltip).toContain("Action: Start a bounded local harness Check repair session");
    expect(view.localSummary).toBe("Validation reported a failure. See technical details.");
    expect(view.tooltip).not.toContain("Click to start local Check repair.");
    expect(view.tooltip).toContain("Checks: Harness validation");
    expect(view.tooltip).not.toContain("Error:");
    expect(view.tooltip).toContain("Verbose command output line");
  });

  it("retains later failures and green-first validation output in technical evidence", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        failingChecks: [
          {
            name: "Harness validation",
            status: "completed",
            conclusion: "failure",
            detailsUrl: null,
          },
        ],
        error: [
          "Harness validation exited with 1: ✅ INDEX.md audit clean",
          "✅ checklist audit clean",
          "ERROR: epics/E0005-pivan/T0123/checklist.md: Expecting ',' delimiter at line 14",
          "failed validation detail: task-state schema mismatch",
        ].join("\n"),
      }),
    );

    expect(view.visible).toBe(true);
    expect(view.tooltip).toContain(
      "ERROR: epics/E0005-pivan/T0123/checklist.md: Expecting ',' delimiter at line 14",
    );
    expect(view.tooltip).toContain("failed validation detail");
    expect(view.tooltip).toContain("Diagnostic: Harness validation exited with 1: ✅");
  });

  it("keeps full captured diagnostics beyond the former three-line and 160-character limits", () => {
    const longFailure = `ERROR: epics/E0005-pivan/T0123/kanban.json: ${"schema drift ".repeat(30)}missing repository metadata`;
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        error: [
          "✅ INDEX.md audit clean",
          longFailure,
          "ERROR: epics/E0005-pivan/T0123/checklist.md: progress mismatch",
          "ERROR: epics/E0005-pivan/T0123/trace.md: missing trace entry",
          "ERROR: epics/E0005-pivan/T0123/plan.md: invalid plan",
        ].join("\n"),
      }),
    );

    const diagnosticLines = view.tooltip
      .split("\n")
      .filter((line) => line.startsWith("Diagnostic"));
    expect(diagnosticLines).toHaveLength(1);
    expect(view.tooltip).toContain(longFailure);
    expect(view.tooltip).toContain("✅ INDEX.md audit clean");
    expect(view.tooltip).toContain("plan.md: invalid plan");
    expect(view.localSummary).toContain("3 more failing diagnostics");
  });

  it("keeps a conservative summary when only green diagnostic text was captured", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        failingChecks: [
          {
            name: "Harness validation",
            status: "completed",
            conclusion: "failure",
            detailsUrl: null,
          },
        ],
        error: "✅ INDEX.md audit clean\n✅ README.md audit clean",
      }),
    );

    expect(view.visible).toBe(true);
    expect(view.localSummary).toBe("Validation reported a failure. See technical details.");
    expect(view.tooltip).toContain("Diagnostic: ✅ INDEX.md audit clean");
  });

  it("renders unavailable local harness diagnostics without repository Actions fallback", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "unavailable",
        summary: "Local harness checks unavailable",
        error: "Required local check script is missing: pivan-harness validate-harness",
      }),
    );

    expect(view.visible).toBe(true);
    expect(view.label).toBe("CI —");
    expect(view.tone).toBe("warning");
    expect(view.clickable).toBe(true);
    expect(view.navigationTarget).toBeNull();
    expect(view.repairTarget?.kind).toBe("local-harness-repair");
    expect(view.tooltip).toContain("Required local check script is missing");
  });

  it("hides pending harness/control CI navigation and preserves failed repository Actions navigation", () => {
    const pending = describeWorkspaceCiIndicator(
      record({
        source: "harness-control",
        repository: "OWNER/pivan-workspace",
        branch: "main",
        state: "pending",
        summary: "Harness/control CI running",
        runId: 42,
        runName: "Harness Guardrails",
        runUrl: "https://github.com/OWNER/pivan-workspace/actions/runs/42",
      }),
    );
    expect(pending.visible).toBe(false);
    expect(pending.navigationTarget).toBeNull();

    const failed = describeWorkspaceCiIndicator(
      record({
        source: "harness-control",
        repository: "OWNER/pivan-workspace",
        branch: "main",
        state: "failed",
        summary: "Harness/control CI failed",
      }),
    );
    expect(failed.visible).toBe(true);
    expect(failed.navigationTarget).toEqual({
      kind: "repository-actions",
      label: "Open repository Actions",
      url: "https://github.com/OWNER/pivan-workspace/actions",
    });
  });
});
