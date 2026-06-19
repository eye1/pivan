import { describe, expect, it } from "vitest";
import { describeWorkspaceCiIndicator } from "../lib/workspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../types";

function record(overrides: Partial<WorkspaceCiMonitorRecord> = {}): WorkspaceCiMonitorRecord {
  return {
    source: "harness-control",
    repository: "spletnik/km-repo-tasks",
    branch: "main",
    state: "passed",
    summary: "Harness/control CI passed",
    checkedAt: "2026-06-19T00:01:00Z",
    runId: 42,
    runName: "Harness Guardrails",
    runUrl: "https://github.com/spletnik/km-repo-tasks/actions/runs/42",
    headSha: "abc123",
    failingChecks: [],
    pendingChecks: [],
    error: null,
    ...overrides,
  };
}

describe("describeWorkspaceCiIndicator", () => {
  it("renders passed workspace CI as a muted clickable indicator", () => {
    const view = describeWorkspaceCiIndicator(record());

    expect(view.label).toBe("CI ✓");
    expect(view.tone).toBe("muted");
    expect(view.clickable).toBe(true);
    expect(view.tooltip).toContain("Repository/branch: spletnik/km-repo-tasks@main");
    expect(view.tooltip).toContain("Run/check: Harness Guardrails #42 · —");
  });

  it("renders failing workspace CI as a prominent indicator with check and error detail", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "failed",
        summary: "Harness/control CI failed: Harness Guardrails",
        failingChecks: [
          {
            name: "Harness Guardrails",
            status: "completed",
            conclusion: "failure",
            detailsUrl: null,
          },
        ],
        error: "guardrail failed",
      }),
    );

    expect(view.label).toBe("CI !");
    expect(view.tone).toBe("danger");
    expect(view.ariaLabel).toContain("Harness/control CI failed");
    expect(view.tooltip).toContain("Run/check: Harness Guardrails #42 · Harness Guardrails");
    expect(view.tooltip).toContain("Error: guardrail failed");
  });

  it("degrades missing workspace CI state to an inert unknown indicator", () => {
    const view = describeWorkspaceCiIndicator(null);

    expect(view.label).toBe("CI ?");
    expect(view.tone).toBe("unknown");
    expect(view.clickable).toBe(false);
    expect(view.tooltip).toContain("Checked: not checked yet");
    expect(view.tooltip).toContain("Open run: No run URL available");
  });
});
