import { describe, expect, it } from "vitest";
import { makeTaskSummary } from "./factories";
import {
  emptyKanbanMetadata,
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import {
  buildKanbanSchedulerFiles,
  updateKanbanPlanningSessionCostContent,
} from "../features/kanban/model/kanbanMetadataWriter";
import type { KanbanSchedulerUpdateRequest } from "../features/kanban/domain/schedulerTypes";

const at = "2026-10-01T18:00:00Z";
function observe(content: string | null, request: Partial<KanbanSchedulerUpdateRequest> = {}) {
  return parseKanbanJsonContent(
    buildKanbanSchedulerFiles({
      task: makeTaskSummary(),
      existingKanbanContent: content,
      existingTraceContent: "# Trace\n",
      timestamp: at,
      request: {
        runState: "running",
        runId: "run-1",
        attempt: 1,
        controller: "test",
        nextAction: "Observe",
        resumePrompt: "Continue",
        traceSummary: "Observation",
        evidence: "Observed physical worker state",
        ...request,
      },
    }).kanbanContent,
  )!;
}

describe("coordinated fresh task delivery defaults", () => {
  it("creates v3 journal2 without a native receipt, failure adoption or invented phase timestamp", () => {
    const fresh = observe(null);
    expect(fresh.schemaVersion).toBe(3);
    expect(fresh.phaseDeclaredAt).toBeNull();
    expect(fresh.localValidation).toEqual({
      version: 2,
      legacyFailure: null,
      requirements: [],
      observations: [],
    });
    expect(fresh.currentLane).toBe("Coding");
    expect(fresh.substate).toBe("Working");
    expect(fresh.transitions).toEqual([]);
  });
  it("guided Create planning cost uses the same profile in Intake, without starting a worker", () => {
    const fresh = parseKanbanJsonContent(
      updateKanbanPlanningSessionCostContent({
        existingKanbanContent: null,
        cost: 1,
        timestamp: at,
      }),
    )!;
    expect(fresh.schemaVersion).toBe(3);
    expect(fresh.localValidation?.version).toBe(2);
    expect(fresh.phaseDeclaredAt).toBeNull();
    expect(fresh.currentLane).toBe("Intake");
    expect(fresh.scheduler).toBeNull();
  });
  it("first explicit Start initializes phase once and preserves selected gates afterward", () => {
    const fresh = observe(null, {
      implementationStartedAt: at,
      hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
    });
    expect(fresh.phaseDeclaredAt).toBe(at);
    expect(fresh.transitions).toHaveLength(1);
    fresh.currentLane = "QA";
    fresh.substate = "Blocked";
    const next = observe(stringifyKanbanMetadata(fresh), {
      runState: "failed",
      hitlGates: { qaManualSmoke: false, reviewPr: false, deployRelease: false },
    });
    expect(next.currentLane).toBe("QA");
    expect(next.substate).toBe("Blocked");
    expect(next.phaseDeclaredAt).toBe(at);
    expect(next.hitlGates).toEqual(fresh.hitlGates);
    expect(next.localValidation).toEqual(fresh.localValidation);
    expect(next.transitions).toEqual(fresh.transitions);
  });
  it.each(["succeeded", "failed", "blocked", "needs-operator"] as const)(
    "%s reports physical state without interpreting narrative as action authority",
    (runState) => {
      const original = observe(null, { implementationStartedAt: at });
      original.currentLane = "Integrate";
      for (const evidence of [
        "",
        "Open PR, failed smoke, merge approval required",
        "Safe auto-merge allowed, tests passed",
        "Done evidence pending",
      ]) {
        const next = observe(stringifyKanbanMetadata(original), {
          runState,
          evidence,
          lastOutcome: evidence,
        });
        expect(next.scheduler?.runState).toBe(runState);
        expect(next.scheduler?.lastOutcome).toBe(evidence);
        expect(next.currentLane).toBe("Integrate");
        expect(next.substate).toBe(original.substate);
        expect(next.localValidation).toEqual(original.localValidation);
      }
    },
  );
  it.each([1, 2] as const)(
    "historical schema %s remains readable and is never silently adopted by observation",
    (schemaVersion) => {
      const historical = emptyKanbanMetadata();
      historical.schemaVersion = schemaVersion;
      delete historical.phaseDeclaredAt;
      if (schemaVersion === 1) delete historical.localValidation;
      else
        historical.localValidation = {
          version: 1,
          legacyFailure: null,
          requirements: [],
          observations: [],
        };
      historical.currentLane = "Review/PR";
      historical.substate = "Done evidence pending";
      const next = observe(stringifyKanbanMetadata(historical), {
        runState: "succeeded",
        evidence: "No PR URL and no permission",
      });
      expect(next.schemaVersion).toBe(schemaVersion);
      expect(next.localValidation).toEqual(historical.localValidation);
      expect(next.phaseDeclaredAt).toBeUndefined();
      expect(next.currentLane).toBe(historical.currentLane);
      expect(next.substate).toBe(historical.substate);
    },
  );
});
