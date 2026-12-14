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

function failedRecord(error: string): WorkspaceCiMonitorRecord {
  return record({
    state: "failed",
    summary: "Local harness checks failed: Harness validation",
    failingChecks: [
      { name: "Harness validation", status: "completed", conclusion: "failure", detailsUrl: null },
    ],
    error,
  });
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
      failedRecord(
        [
          "Repairing generated progress summaries before strict harness validation...",
          "ERROR: /workspace/epics/E0007/INDEX.md: canonical task table not found",
        ].join("\n"),
      ),
    );

    expect(view.visible).toBe(true);
    expect(view.label).toBe("CI !");
    expect(view.tone).toBe("danger");
    expect(view.clickable).toBe(true);
    expect(view.repairTarget).toEqual({
      kind: "local-harness-repair",
      label: "Start local harness Check repair session",
    });
    expect(view.tooltip).toBe(view.localSummary);
    expect(view.tooltip).not.toContain("/workspace/");
  });

  it("hides recoverable scratch local harness failures from the toolbar without repair", () => {
    const view = describeWorkspaceCiIndicator(
      failedRecord(
        "ERROR: /workspace/epics/E0007/T0001/tmp/smoke-workspace/epics/E0007/T0999/kanban.json: repositories[0] schema drift: missing=[], extra=['worktree']",
      ),
    );

    expect(view.visible).toBe(false);
    expect(view.label).not.toBe("CI ⚠");
    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).not.toContain("/workspace/");
  });

  it("hides active task lock local harness failures from the toolbar without repair", () => {
    const view = describeWorkspaceCiIndicator(
      failedRecord(
        "WARN: /workspace/epics/E0007/T0583/kanban.json: active-task-lock-warning: E0007/T0583 owner=tester status=🟡 In progress lane=Implementation substate=Running runState=running",
      ),
    );

    expect(view.visible).toBe(false);
    expect(view.label).not.toBe("CI ⚠");
    expect(view.clickable).toBe(false);
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).not.toContain("/workspace/");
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
    expect(view.tooltip).toBe(view.localSummary);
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
  ])("hides non-actionable local Check %s from the toolbar", (_label, diagnostic, _signature) => {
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
    expect(view.tooltip).toBe(view.localSummary);
  });

  it("separates compact local presentation from complete technical evidence", () => {
    const view = describeWorkspaceCiIndicator(
      failedRecord(
        "Harness validation exited with 1: validation failed\nVerbose command output line that belongs in the repair prompt rather than the toolbar tooltip",
      ),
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
    expect(view.localSummary).toBe("Validation reported a failure; the cause is unavailable.");
    expect(view.tooltip).toBe(view.localSummary);
    expect(view.tooltip).not.toContain("Verbose command output line");
  });

  it("retains later failures and green-first validation output in technical evidence", () => {
    const view = describeWorkspaceCiIndicator(
      failedRecord(
        [
          "Harness validation exited with 1: ✅ INDEX.md audit clean",
          "✅ checklist audit clean",
          "ERROR: epics/E0005-pivan/T0123/checklist.md: Expecting ',' delimiter at line 14",
          "failed validation detail: task-state schema mismatch",
        ].join("\n"),
      ),
    );

    expect(view.visible).toBe(true);
    expect(view.tooltip).toContain("E0005/T0123");
    expect(view.tooltip).not.toContain("epics/");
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

    expect(view.tooltip).not.toContain(longFailure);
    expect(view.tooltip).not.toContain("INDEX.md");
    expect(view.localSummary).toContain("3 additional failing diagnostics");
  });

  it("filters five interleaved warnings/counts without losing later failure context or mutating raw input", () => {
    const failure = `- /workspace/epics/E0005-pivan/T1426-task/checklist.md: R10: Non-checkbox line in phase body: '${"long failure context ".repeat(30)}'`;
    const retained = [
      "Harness validation exited with 1: ✅ INDEX.md audit clean",
      "files: 1899",
      "ignored scratch: 0",
      "valid: 1899",
      "failures: 0",
      "Harness validation failed:",
      failure,
    ];
    const raw = [
      ...retained.slice(0, 4),
      "  warnings: 5  ",
      ...[1394, 1404, 1411].map((id) => ` WARN: /workspace/E0005/T${id}: stale task lock`),
      retained[4],
      "WARN: /workspace/E0005/T1412: unsafe active task lock at /task/.lock: status=✅ Done",
      retained[5],
      "WARN: /workspace/E0005/T1413: stale task lock",
      failure,
    ].join("\r\n");
    const source = Object.freeze(failedRecord(raw));
    const view = describeWorkspaceCiIndicator(source);
    expect(view.tooltip).not.toContain("/workspace/");
    expect(source.error).toBe(raw);
    expect(view.visible).toBe(true);
    expect(view.state).toBe("failed");
    expect(view.repairTarget).not.toBeNull();
    expect(view.localSummary).toBe("Validation reported a failure; the cause is unavailable.");
  });

  it("preserves embedded warning markers, unknown grammar, errors and their order", () => {
    const retained = [
      'ERROR: quoted reason "WARN: unsafe active task lock"',
      "warnings: unknown",
      "warnings: 2 failed parsing",
      "WARNING: unknown prefix",
      "warn: unknown casing",
      "warnings: -1",
      "Unprefixed continuation stays visible",
      "FAILED: warnings: 5 is invalid",
    ];
    const view = describeWorkspaceCiIndicator(
      failedRecord(["WARN: hidden", "warnings: 0", ...retained, "\twarnings: 15\t"].join("\n")),
    );
    expect(view.tooltip).toContain("additional failing diagnostic");
    expect(view.tooltip).not.toContain("hidden");
    expect(view.tooltip).not.toContain("warnings: 0");
    expect(view.tooltip).not.toContain("warnings: 15");
  });

  it.each(["failed", "unavailable"] as const)(
    "keeps warning-only %s actionable with an honest non-warning fallback",
    (state) => {
      const source = failedRecord(" \tWARN: stale task lock\r\n warnings: 1 \r\n");
      const view = describeWorkspaceCiIndicator({ ...source, state });
      expect(view.state).toBe(state);
      expect(view.visible).toBe(true);
      expect(view.repairTarget).not.toBeNull();
      expect(view.tooltip).toBe("No non-warning diagnostic detail captured in the Check snapshot.");
      expect(view.localSummary).toBe(
        "No non-warning diagnostic detail captured in the Check snapshot.",
      );
      expect(view.tooltip).not.toContain("stale task lock");
    },
  );

  it.each([null, "", " \r\n\t"])("preserves honest absent-diagnostic fallback for %j", (error) => {
    const view = describeWorkspaceCiIndicator({ ...failedRecord(""), error });
    expect(view.tooltip).toBe("No diagnostic captured in the Check snapshot.");
    expect(view.visible).toBe(true);
  });

  it("does not filter harness/control diagnostics", () => {
    const raw = "WARN: retained control warning\nwarnings: 5\nERROR: control failure";
    const view = describeWorkspaceCiIndicator({ ...failedRecord(raw), source: "harness-control" });
    expect(view.tooltip).toContain(`Error: ${raw}`);
    expect(view.localSummary).toBeNull();
  });

  it("keeps a conservative summary when only green diagnostic text was captured", () => {
    const view = describeWorkspaceCiIndicator(
      failedRecord("✅ INDEX.md audit clean\n✅ README.md audit clean"),
    );

    expect(view.visible).toBe(true);
    expect(view.localSummary).toBe("Validation reported a failure; the cause is unavailable.");
    expect(view.tooltip).not.toContain("INDEX.md");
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
    expect(view.tooltip).toContain("Check could not complete");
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
