import { describe, expect, it } from "vitest";
import { describeWorkspaceCiIndicator } from "../lib/workspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../types";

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
  it("renders local harness check success without GitHub navigation", () => {
    const view = describeWorkspaceCiIndicator(record());

    expect(view.visible).toBe(true);
    expect(view.label).toBe("CI ✓");
    expect(view.tone).toBe("success");
    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.tooltip).toContain("Local harness Check: Local harness check passed");
    expect(view.tooltip).toContain("Workspace: selected workspace");
    expect(view.tooltip).toContain("Navigation: No navigation target available");
  });

  it("renders pending local harness checks as an inert pending indicator", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "pending",
        summary: "Local harness checks running",
        pendingChecks: [
          { name: "Harness validation", status: "in_progress", conclusion: null, detailsUrl: null },
        ],
      }),
    );

    expect(view.visible).toBe(true);
    expect(view.label).toBe("CI …");
    expect(view.tone).toBe("pending");
    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.tooltip).toContain("Checks: Harness validation");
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
          "ERROR: /workspace/epics/E0007/T001/tmp/smoke-workspace/epics/E0007/T999/kanban.json: repositories[0] schema drift: missing=[], extra=['worktree']",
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
          "WARN: /workspace/epics/E0007/T583/kanban.json: active-task-lock-warning: E0007/T583 owner=tester status=🟡 In progress lane=Implementation substate=Running runState=running",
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

  it("renders failing local harness checks with a concise repair-focused tooltip", () => {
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
    expect(view.tooltip).toContain("Click to start local Check repair.");
    expect(view.tooltip).toContain("Checks: Harness validation");
    expect(view.tooltip).not.toContain("Error:");
    expect(view.tooltip).not.toContain("Verbose command output line");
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

  it("keeps legacy GitHub-backed harness CI navigation for non-local records", () => {
    const view = describeWorkspaceCiIndicator(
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

    expect(view.visible).toBe(true);
    expect(view.navigationTarget).toEqual({
      kind: "current-run",
      label: "Open current run",
      url: "https://github.com/OWNER/pivan-workspace/actions/runs/42",
    });
    expect(view.tooltip).toContain("Harness/control CI: Harness/control CI running");
  });

  it("keeps missing local status inert", () => {
    const view = describeWorkspaceCiIndicator(null);

    expect(view.visible).toBe(true);
    expect(view.label).toBe("CI ?");
    expect(view.tone).toBe("unknown");
    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.tooltip).toContain("Checked: not checked yet");
  });
});
