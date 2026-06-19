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
  it("renders pending workspace CI with current-run navigation", () => {
    const view = describeWorkspaceCiIndicator(record({ state: "pending" }));

    expect(view.label).toBe("CI …");
    expect(view.tone).toBe("pending");
    expect(view.clickable).toBe(true);
    expect(view.navigationTarget).toEqual({
      kind: "current-run",
      label: "Open current run",
      url: "https://github.com/spletnik/km-repo-tasks/actions/runs/42",
    });
    expect(view.tooltip).toContain("Repository/branch: spletnik/km-repo-tasks@main");
    expect(view.tooltip).toContain("Run/check: Harness Guardrails #42 · —");
    expect(view.tooltip).toContain(
      "Navigation: Open current run: https://github.com/spletnik/km-repo-tasks/actions/runs/42",
    );
  });

  it("renders completed workspace CI with repository Actions navigation", () => {
    const view = describeWorkspaceCiIndicator(record());

    expect(view.label).toBe("CI ✓");
    expect(view.tone).toBe("muted");
    expect(view.clickable).toBe(true);
    expect(view.navigationTarget).toEqual({
      kind: "repository-actions",
      label: "Open repository Actions",
      url: "https://github.com/spletnik/km-repo-tasks/actions",
    });
    expect(view.tooltip).toContain(
      "Navigation: Open repository Actions: https://github.com/spletnik/km-repo-tasks/actions",
    );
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
    expect(view.navigationTarget?.url).toBe("https://github.com/spletnik/km-repo-tasks/actions");
  });

  it("renders unavailable workspace CI diagnostics with repository Actions navigation when the repo is known", () => {
    const view = describeWorkspaceCiIndicator(
      record({
        state: "unavailable",
        summary: "Harness/control CI monitor unavailable",
        runUrl: null,
        error:
          "GitHub CLI (`gh`) is not installed. Install and authenticate it: `brew install gh && gh auth login`.",
      }),
    );

    expect(view.label).toBe("CI —");
    expect(view.tone).toBe("warning");
    expect(view.clickable).toBe(true);
    expect(view.navigationTarget?.label).toBe("Open repository Actions");
    expect(view.tooltip).toContain("brew install gh && gh auth login");
  });

  it("keeps pending workspace CI inert when no active run URL exists", () => {
    const view = describeWorkspaceCiIndicator(record({ state: "pending", runUrl: null }));

    expect(view.clickable).toBe(false);
    expect(view.navigationTarget).toBeNull();
    expect(view.tooltip).toContain("Navigation: No navigation target available");
  });

  it("keeps missing or malformed repositories inert when no navigation target can be derived", () => {
    const missing = describeWorkspaceCiIndicator(null);
    const malformed = describeWorkspaceCiIndicator(
      record({ repository: "not a slug", runUrl: null }),
    );

    expect(missing.label).toBe("CI ?");
    expect(missing.tone).toBe("unknown");
    expect(missing.clickable).toBe(false);
    expect(missing.navigationTarget).toBeNull();
    expect(missing.tooltip).toContain("Checked: not checked yet");
    expect(missing.tooltip).toContain("Navigation: No navigation target available");
    expect(malformed.clickable).toBe(false);
    expect(malformed.navigationTarget).toBeNull();
  });
});
