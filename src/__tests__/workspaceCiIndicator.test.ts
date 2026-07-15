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

    expect(view.label).toBe("CI …");
    expect(view.tone).toBe("pending");
    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.tooltip).toContain("Checks: Harness validation");
  });

  it("renders recoverable scratch local harness failures as warnings without repair", () => {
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
          "ERROR: /workspace/epics/E0007/T001/tmp/smoke-workspace/epics/E0007/T999/v1/kanban.json: repositories[0] schema drift: missing=[], extra=['worktree']",
      }),
    );

    expect(view.label).toBe("CI ⚠");
    expect(view.tone).toBe("warning");
    expect(view.clickable).toBe(false);
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).toContain("Category: ignored scratch · scratch-kanban-schema-drift");
    expect(view.tooltip).toContain("Ignore task-local scratch/smoke kanban state");
  });

  it("renders active task lock local harness failures as warnings without repair", () => {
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
          "WARN: /workspace/epics/E0007/T583/v1/kanban.json: active-task-lock-warning: E0007/T583 owner=tester status=🟡 In progress lane=Coding substate=Running runState=running",
      }),
    );

    expect(view.label).toBe("CI ⚠");
    expect(view.tone).toBe("warning");
    expect(view.clickable).toBe(false);
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).toContain("Category: recoverable warning · active-task-lock-warning");
    expect(view.tooltip).toContain("normal in-flight Kanban task activity");
  });

  it("renders stale installed local-check runtime diagnostics as warnings without repair", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Local harness checks failed: Harness validation",
        error:
          "Harness validation exited with 2: rh-validate-harness.py: error: unrecognized arguments: --local-check-noise-policy",
      }),
    );

    expect(view.label).toBe("CI ⚠");
    expect(view.tone).toBe("warning");
    expect(view.clickable).toBe(false);
    expect(view.repairTarget).toBeNull();
    expect(view.tooltip).toContain("local-check-runtime-skew");
    expect(view.tooltip).toContain("Update or reinstall the bundled Pivan harness runtime");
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
        repository: "OWNER/km-repo-tasks",
        branch: "main",
        state: "pending",
        summary: "Harness/control CI running",
        runId: 42,
        runName: "Harness Guardrails",
        runUrl: "https://github.com/OWNER/km-repo-tasks/actions/runs/42",
      }),
    );

    expect(view.navigationTarget).toEqual({
      kind: "current-run",
      label: "Open current run",
      url: "https://github.com/OWNER/km-repo-tasks/actions/runs/42",
    });
    expect(view.tooltip).toContain("Harness/control CI: Harness/control CI running");
  });

  it("keeps missing local status inert", () => {
    const view = describeWorkspaceCiIndicator(null);

    expect(view.label).toBe("CI ?");
    expect(view.tone).toBe("unknown");
    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.tooltip).toContain("Checked: not checked yet");
  });
});
