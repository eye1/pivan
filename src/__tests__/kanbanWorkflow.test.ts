import { describe, expect, it } from "vitest";
import { makeKanbanMetadata, makeTaskSummary } from "./factories/index";
import { deriveStartWorkflowEligibility } from "../features/kanban/model/kanbanWorkflow";

describe("kanbanWorkflow", () => {
  it("allows a runnable task without existing Kanban metadata", () => {
    const result = deriveStartWorkflowEligibility(
      makeTaskSummary({
        statusText: "🟡 Not started",
        kanban: null,
      }),
    );

    expect(result.eligible).toBe(true);
  });

  it("blocks unfinalized task-creation stubs", () => {
    const result = deriveStartWorkflowEligibility(
      makeTaskSummary({
        statusText: "🟡 Not started",
        taskCreationState: "creating",
        kanban: null,
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.reasons.join(" ")).toContain("Task creation is not finalized");
  });

  it.each(["creating", "finalized", undefined] as const)(
    "blocks proposed tasks until proposal approval for creation state %s",
    (taskCreationState) => {
      const result = deriveStartWorkflowEligibility(
        makeTaskSummary({
          statusText: "🔵 Proposed",
          taskCreationState,
          kanban: null,
        }),
      );

      expect(result.eligible).toBe(false);
      expect(result.reasons.join(" ")).toContain("proposal is awaiting operator approval");
      expect(result.reasons.join(" ")).not.toContain("Task creation is not finalized");
    },
  );

  it("blocks terminal, locked, already initialized, or active-run tasks", () => {
    expect(
      deriveStartWorkflowEligibility(makeTaskSummary({ statusText: "✅ Done" })).eligible,
    ).toBe(false);
    expect(
      deriveStartWorkflowEligibility(
        makeTaskSummary({
          statusText: "🟡 Not started",
          lock: { owner: "someone", started: "2026-06-05T15:00:00Z" },
        }),
      ).reasons.join(" "),
    ).toContain("already locked");
    expect(
      deriveStartWorkflowEligibility(
        makeTaskSummary({
          statusText: "🟡 In progress",
          kanban: makeKanbanMetadata({
            scheduler: {
              runState: "running",
              runId: "workflow-1",
              attempt: 1,
              controller: "gui-kanban-one-click",
              taskPath: "/ws/task",
              version: null,
              piSession: null,
              piSessionName: null,
              piSessionPath: null,
              continuationOf: null,
              executionModel: null,
              sessionCostUsd: null,
              started: null,
              lastHeartbeat: null,
              pauseRequested: null,
              stopRequested: null,
              stopReason: null,
              lastOutcome: null,
            },
          }),
        }),
      ).reasons.join(" "),
    ).toContain("already initialized");
  });
});
