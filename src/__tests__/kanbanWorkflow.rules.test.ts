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

  it.each(["creating", "finalized", null] as const)(
    "refuses proposed Start even at 100 percent with creation state %s",
    (taskCreationState) => {
      const task = makeTaskSummary({
        statusText: "🔵 Proposed",
        taskCreationState,
        progressPercent: 100,
        kanban: null,
      });
      expect(deriveStartWorkflowEligibility(task).eligible).toBe(false);
      expect(deriveStartWorkflowEligibility(task).reasons.join(" ")).toContain(
        "awaiting operator approval",
      );
    },
  );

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

  it("blocks terminal, assigned, already initialized, or active-run tasks", () => {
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
    ).toBe("Task is assigned to someone; release that assignment before a fresh Start.");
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
