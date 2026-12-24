import { describe, expect, it } from "vitest";
import {
  buildKanbanAutonomyPolicy,
  buildTaskSpecificKanbanPolicy,
} from "../features/kanban/model/kanbanAutonomy";
import { makeKanbanGuardrail, makeKanbanMetadata, makeKanbanScheduler } from "./factories/index";

describe("Kanban task-specific policy", () => {
  it("keeps custom exceptions without repeating generated defaults", () => {
    const policy = buildTaskSpecificKanbanPolicy(
      makeKanbanMetadata({
        autonomyLevel: "A2",
        allowedActions: [
          "Edit code/docs in allowed scope",
          "Use focused tests",
          "read task files; lock/activate the task; inspect and edit task/source files within task scope",
        ],
        forbiddenActions: [
          "Touch production deploy",
          "deploy; protected branch changes; bypass failed guardrails; mark lifecycle Done without completion evidence",
        ],
        stopConditions: [
          "Ask if branch mismatch appears",
          "unclear task scope; unsafe branch state; validation failure needing judgment",
        ],
      }),
    );
    expect(policy).toEqual({
      allowedActions: ["Use focused tests"],
      forbiddenActions: ["Touch production deploy"],
      stopConditions: ["Ask if branch mismatch appears"],
    });
  });
});

describe("Kanban Details autonomy gates", () => {
  it("shows the manual autonomy gate", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: makeKanbanMetadata({ autonomyLevel: "A0" }),
      laneId: "review-pr",
    });
    expect(policy.gates).toEqual(["A0/manual tasks cannot be dispatched autonomously."]);
  });

  it("keeps failed guardrails independent of the Delivery autonomy gates", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: makeKanbanMetadata({
        autonomyLevel: "A3",
        currentLane: "Integrate",
        guardrails: [makeKanbanGuardrail({ status: "failed" })],
      }),
      laneId: "review-pr",
    });
    expect(policy.gates).toEqual([]);
  });

  it("shows terminal and saved pause gates", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: makeKanbanMetadata({
        autonomyLevel: "A3",
        scheduler: makeKanbanScheduler({ pauseRequested: true }),
      }),
      laneId: "done",
    });
    expect(policy.gates).toEqual([
      "Task is already done; autonomous dispatch is not applicable.",
      "Saved Stop/Pause blocks worker execution; inspection and reports remain available.",
    ]);
  });
});
