import { describe, expect, it } from "vitest";
import { makeTaskSummary } from "./factories";
import { deriveStartWorkflowEligibility } from "../lib/kanbanWorkflow";

describe("kanbanWorkflow", () => {
  it("allows a runnable task without existing Kanban metadata", () => {
    const result = deriveStartWorkflowEligibility(
      makeTaskSummary({
        statusText: "🟡 Not started",
        latestVersion: "v1",
        kanban: null,
      }),
    );

    expect(result.eligible).toBe(true);
  });

  it("blocks unfinalized task-creation stubs", () => {
    const result = deriveStartWorkflowEligibility(
      makeTaskSummary({
        statusText: "🟡 Not started",
        latestVersion: "v1",
        taskCreationState: "creating",
        kanban: null,
      }),
    );

    expect(result.eligible).toBe(false);
    expect(result.reasons.join(" ")).toContain("Task creation is not finalized");
  });

  it("blocks terminal, locked, already initialized, or active-run tasks", () => {
    expect(
      deriveStartWorkflowEligibility(
        makeTaskSummary({ statusText: "✅ Done", latestVersion: "v1" }),
      ).eligible,
    ).toBe(false);
    expect(
      deriveStartWorkflowEligibility(
        makeTaskSummary({
          statusText: "🟡 Not started",
          latestVersion: "v1",
          lock: { owner: "someone", started: "2026-06-05T15:00:00Z" },
        }),
      ).reasons.join(" "),
    ).toContain("already locked");
    expect(
      deriveStartWorkflowEligibility(
        makeTaskSummary({
          statusText: "🟡 In progress",
          latestVersion: "v1",
          kanban: {
            modeType: "Dispatcher-managed",
            autonomyLevel: "A3",
            ownerSession: null,
            lastUpdated: null,
            currentLane: "Coding",
            substate: "Running",
            returnCount: 0,
            targetReturnLane: null,
            repos: [],
            baseBranch: null,
            featureBranch: null,
            pr: null,
            deployTarget: null,
            guardrails: [],
            handoffNextAction: null,
            handoffResumePrompt: null,
            handoffEvidence: null,
            transitions: [],
            pushback: null,
            scheduler: {
              runState: "running",
              runId: "workflow-1",
              attempt: 1,
              controller: "gui-kanban-one-click",
              piSession: null,
              started: null,
              deadline: null,
              lastHeartbeat: null,
              pauseRequested: null,
              stopRequested: null,
              stopReason: null,
              lastOutcome: null,
            },
            warnings: [],
          },
        }),
      ).reasons.join(" "),
    ).toContain("already initialized");
  });
});
