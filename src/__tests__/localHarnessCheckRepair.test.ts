import { describe, expect, it } from "vitest";
import { buildLocalHarnessCheckRepairPrompt } from "../promptTemplates/localHarnessCheckRepairPrompt";
import type { WorkspaceCiMonitorRecord } from "../types";

function record(overrides: Partial<WorkspaceCiMonitorRecord> = {}): WorkspaceCiMonitorRecord {
  return {
    source: "local-harness",
    repository: null,
    branch: "selected workspace",
    state: "failed",
    summary: "Local harness checks failed: Harness validation",
    checkedAt: "2026-07-07T10:16:00Z",
    runId: null,
    runName: "Local harness checks",
    runUrl: null,
    headSha: null,
    failingChecks: [
      { name: "Harness validation", status: "completed", conclusion: "failure", detailsUrl: null },
    ],
    pendingChecks: [],
    error: "INDEX audit failed",
    ...overrides,
  };
}

describe("buildLocalHarnessCheckRepairPrompt", () => {
  it("includes bounded local Check diagnostics and safe repair gates", () => {
    const prompt = buildLocalHarnessCheckRepairPrompt({
      workspaceRoot: "/ws",
      record: record(),
      sweepInFlight: true,
      lastSweepAt: "2026-07-07T10:15:00Z",
      lastError: null,
    });

    expect(prompt).toContain("Pivan local harness Check repair Pi session");
    expect(prompt).toContain("Workspace root: /ws");
    expect(prompt).toContain("State: failed");
    expect(prompt).toContain("Local check sweep in flight: yes");
    expect(prompt).toContain("Harness validation — completed/failure");
    expect(prompt).toContain("INDEX audit failed");
    expect(prompt).toContain(
      "authorized to perform bounded operational harness/control repairs without creating a separate task",
    );
    expect(prompt).toContain(
      "Do not create a new task for routine generated summary, progress, checklist, kanban, or INDEX repair",
    );
    expect(prompt).toContain("Create or switch tasks only when the repair expands beyond");
    expect(prompt).toContain("Stop for foreign locks, conflicts, unsafe branch/worktree state");
    expect(prompt).toContain("validation-semantics changes");
    expect(prompt).toContain("Do not weaken shared harness validation semantics");
  });

  it("bounds long error output to the prompt tail", () => {
    const prompt = buildLocalHarnessCheckRepairPrompt({
      workspaceRoot: "/ws",
      record: record({ error: `${"x".repeat(50)}tail` }),
      errorCharLimit: 8,
    });

    expect(prompt).toContain("output truncated to last 8 characters");
    expect(prompt).toContain("xxxxtail");
    expect(prompt).not.toContain("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxtail");
  });
});
