import { bundledPrompt } from "./fixtures/bundledPrompts";
import { describe, expect, it, vi } from "vitest";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../features/monitoring/prompts/localHarnessCheckRepairPrompt";
import type { WorkspaceCiMonitorRecord } from "../shared/monitoring";

vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: vi.fn(async (id) => bundledPrompt(id)),
}));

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

describe("buildWorkspaceLocalHarnessCheckRepairPrompt", () => {
  it("includes bounded local Check diagnostics and safe repair gates", async () => {
    const prompt = await buildWorkspaceLocalHarnessCheckRepairPrompt({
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
    expect(prompt).toContain("Local Check category: actionable failure / local-check-failure");
    expect(prompt).toContain(
      "Failure-focused diagnostic excerpt 1 (derived, whitespace normalized):",
    );
    expect(prompt).toContain("Failing checks 1 name: Harness validation");
    expect(prompt).toContain("Failing checks 1 status: completed");
    expect(prompt).toContain("Failing checks 1 conclusion: failure");
    expect(prompt).toContain("INDEX audit failed");
    expect(prompt).toContain("Existing deterministic repairs need no separate task");
    expect(prompt).toContain("pivan-harness validate-harness --repair-generated-progress");
    expect(prompt).toContain("`task/task-state.md` for single-task verification and sync");
    expect(prompt).toContain("create or switch tasks only when the repair grows beyond");
    expect(prompt).toContain("Stop for foreign locks, conflicts");
    expect(prompt).toContain("validation-semantics changes");
    expect(prompt).toContain("Never weaken harness validation");
  });

  it("surfaces failure-focused prompt evidence before the bounded raw output block", async () => {
    const prompt = await buildWorkspaceLocalHarnessCheckRepairPrompt({
      workspaceRoot: "/ws",
      record: record({
        error: [
          "Harness validation exited with 1: ✅ INDEX.md audit clean",
          "✅ README.md audit clean",
          "ERROR: epics/E0005-pivan/T0123/checklist.md: Expecting ',' delimiter at line 14",
        ].join("\n"),
      }),
    });

    const excerptIndex = prompt.indexOf(
      "Failure-focused diagnostic excerpt 1 (derived, whitespace normalized):",
    );
    const failureIndex = prompt.indexOf(
      "ERROR: epics/E0005-pivan/T0123/checklist.md: Expecting ',' delimiter at line 14",
    );
    const rawIndex = prompt.indexOf("Bounded error/output snapshot (record error):");
    expect(excerptIndex).toBeGreaterThan(-1);
    expect(failureIndex).toBeGreaterThan(excerptIndex);
    expect(failureIndex).toBeLessThan(rawIndex);
    expect(prompt).toContain("Harness validation exited with 1: ✅ INDEX.md audit clean");
  });

  it("adds a no-detail prompt fallback while retaining the raw snapshot", async () => {
    const prompt = await buildWorkspaceLocalHarnessCheckRepairPrompt({
      workspaceRoot: "/ws",
      record: record({ error: "✅ INDEX.md audit clean" }),
    });

    expect(prompt).toContain(
      "No specific failing detail captured in the GUI snapshot; rerun the local Check or start repair to inspect live validation.",
    );
    expect(prompt).toContain(
      "Bounded error/output snapshot (record error): ✅ INDEX.md audit clean",
    );
  });

  it("describes recoverable scratch noise before the repair instructions", async () => {
    const prompt = await buildWorkspaceLocalHarnessCheckRepairPrompt({
      workspaceRoot: "/ws",
      record: record({
        error:
          "ERROR: /ws/epics/E0007/T0001/tmp/smoke-workspace/epics/E0007/T0999/kanban.json: repositories[0] schema drift: missing=[], extra=['worktree']",
      }),
    });

    expect(prompt).toContain("Local Check category: ignored scratch / scratch-kanban-schema-drift");
    expect(prompt).toContain("Ignore task-local scratch/smoke kanban state");
  });

  it("retains raw warning/count and later R10 failure evidence independently of tooltip filtering", async () => {
    const raw = [
      "Harness validation exited with 1: ✅ INDEX.md audit clean",
      "warnings: 5",
      ...[1394, 1404, 1411, 1412, 1413].map((id) => `WARN: /ws/E0005/T${id}: stale task lock`),
      "failures: 0",
      "Harness validation failed:",
      "- /ws/epics/E0005-pivan/T1426-task/checklist.md: R10: Non-checkbox line in phase body",
    ].join("\n");
    const source = Object.freeze(record({ error: raw }));
    const prompt = await buildWorkspaceLocalHarnessCheckRepairPrompt({
      record: source,
      errorCharLimit: raw.length,
    });
    expect(prompt).toContain(raw.replace(/\n/g, "\n    "));
    expect(source.error).toBe(raw);

    const longRaw = `${"WARN: historical warning\n".repeat(200)}${raw}`;
    const bounded = await buildWorkspaceLocalHarnessCheckRepairPrompt({
      record: record({ error: longRaw }),
    });
    expect(bounded).toContain(`${longRaw.length} UTF-16 units originally; tail truncated`);
    expect(bounded).toContain(raw.replace(/\n/g, "\n    "));
    expect(bounded).not.toContain(longRaw.replace(/\n/g, "\n    "));
  });

  it("bounds long error output to the prompt tail", async () => {
    const prompt = await buildWorkspaceLocalHarnessCheckRepairPrompt({
      workspaceRoot: "/ws",
      record: record({ error: `${"x".repeat(50)}tail` }),
      errorCharLimit: 8,
    });

    expect(prompt).toContain("54 UTF-16 units originally; tail truncated");
    expect(prompt).toContain("xxxxtail");
    expect(prompt).not.toContain("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxtail");
  });
});
