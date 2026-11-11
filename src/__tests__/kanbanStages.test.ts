import { describe, expect, it } from "vitest";
import {
  KANBAN_LANES,
  deriveKanbanCards,
  formatKanbanLane,
  groupKanbanCardsByLane,
} from "../features/kanban/model/kanbanBoard";
import { normalizePersistedLaneIds, ALL_LANE_IDS } from "../features/kanban/ui/kanbanBoardUi";
import { buildKanbanSchedulerFiles } from "../features/kanban/model/kanbanMetadataWriter";
import { parseKanbanJsonContent } from "../features/kanban/model/kanbanJson";
import { makeEpicSummary, makeKanbanMetadata, makeTaskSummary } from "./factories/index";
import type { KanbanMetadata, KanbanSchedulerRunState } from "../shared/kanban";
import {
  buildKanbanPreflightResumePrompt,
  buildKanbanRunningResumePrompt,
  buildKanbanCleanSessionResumePrompt,
  buildKanbanInterruptedResumePrompt,
} from "../features/kanban/prompts/kanbanHandoffPrompts";
type KanbanSchedulerMetadata = NonNullable<KanbanMetadata["scheduler"]>;

function makeKanbanScheduler(
  overrides: Partial<KanbanSchedulerMetadata> = {},
): KanbanSchedulerMetadata {
  return {
    runState: "running",
    runId: "saved-run",
    attempt: 1,
    controller: "fixture",
    taskPath: "/fixture/task",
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
    ...overrides,
  };
}

// Persisted tokens intentionally differ from the five projected stage labels.
describe("five compatible Kanban stages", () => {
  it("routes every direct Resume compatibility helper to the same stage guide", () => {
    for (const prompt of [
      buildKanbanPreflightResumePrompt({ taskId: "T1612", runId: "fixture" }),
      buildKanbanRunningResumePrompt({
        taskId: "T1612",
        runId: "fixture",
        cockpitSessionId: 1,
        rpcSessionId: "fixture",
      }),
      buildKanbanCleanSessionResumePrompt({
        taskId: "T1612",
        rpcSessionId: "fixture",
        sessionPath: "/fixture/session",
      }),
      buildKanbanCleanSessionResumePrompt({
        taskId: "T1612",
        rpcSessionId: "fixture",
        sessionPath: "/fixture/session",
        autoPromptSent: false,
      }),
      buildKanbanInterruptedResumePrompt({ taskId: "T1612", runId: "fixture" }),
    ])
      expect(prompt).toContain("rh-task/kanban-stages.md");
  });
  it.each([true, false])("describes the exact continuation input (sent %s)", (autoPromptSent) => {
    const prompt = buildKanbanCleanSessionResumePrompt({
      taskId: "T1704",
      rpcSessionId: "fixture",
      sessionPath: "/fixture/session",
      autoPromptSent,
    });
    expect(prompt).toContain(
      autoPromptSent
        ? "sends exactly `Continue from where you left off.`"
        : "does not auto-send `Continue from where you left off.`",
    );
    expect(prompt).not.toContain("resume work");
  });
  it("groups legacy/current lanes once, independently of operation and progress", () => {
    expect(KANBAN_LANES.map((lane) => lane.title)).toEqual([
      "Intake",
      "Implementation",
      "Validation",
      "Delivery",
      "Done",
    ]);
    const lanes = [
      "Intake",
      "Coding",
      "QA",
      "Review/PR",
      "Integrate",
      "Done",
      "Cancelled",
    ] as const;
    const cards = deriveKanbanCards([
      makeEpicSummary({
        tasks: lanes.map((currentLane, index) =>
          makeTaskSummary({
            id: `T${1000 + index}`,
            statusText: "🟡 In progress",
            progressPercent: 0,
            kanban: makeKanbanMetadata({
              currentLane,
              substate: "Blocked",
              scheduler: makeKanbanScheduler({ runState: "running" }),
            }),
          }),
        ),
      }),
    ]);
    const grouped = groupKanbanCardsByLane(cards);
    expect(Object.keys(grouped)).toEqual(ALL_LANE_IDS);
    expect(Object.values(grouped).map((group) => group.length)).toEqual([1, 1, 1, 2, 2]);
    expect(cards.every((card) => card.laneSource === "explicit")).toBe(true);
    expect(cards.find((card) => card.metadata?.currentLane === "Integrate")?.overlays.blocked).toBe(
      true,
    );
    expect(formatKanbanLane("QA")).toBe("Validation");
    expect(formatKanbanLane("Integrate")).toBe("Delivery");
    expect(formatKanbanLane("Cancelled")).toBe("Cancelled");
  });

  it.each([
    [["integrate"], ["review-pr"]],
    [["integrate", "review-pr", "integrate"], ["review-pr"]],
    [
      ["qa", "integrate", "coding"],
      ["qa", "review-pr", "coding"],
    ],
    [[], ALL_LANE_IDS],
    [["unknown"], ALL_LANE_IDS],
  ])("normalizes persisted filters idempotently: %j", (input, expected) => {
    const normalized = normalizePersistedLaneIds(input);
    expect(normalized).toEqual(expected);
    expect(normalizePersistedLaneIds(normalized)).toEqual(expected);
  });

  it.each(["Intake", "Coding", "QA", "Review/PR", "Integrate", "Done", "Cancelled"] as const)(
    "preserves %s through worker outcomes, Resume and enrichment without clearing controls",
    (currentLane) => {
      for (const runState of [
        "running",
        "blocked",
        "failed",
        "needs-operator",
        "succeeded",
        "cancelled",
        "timeout",
      ] as KanbanSchedulerRunState[]) {
        const saved = makeKanbanMetadata({
          currentLane,
          ownerSession: "retained-owner",
          substate: "Blocked",
          hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: true },
          scheduler: makeKanbanScheduler({
            runId: "saved-run",
            pauseRequested: true,
            stopRequested: true,
          }),
          targetReturnLane: "Integrate",
          forbiddenActions: ["deploy"],
        });
        const result = buildKanbanSchedulerFiles({
          task: makeTaskSummary(),
          existingKanbanContent: JSON.stringify(saved),
          existingTraceContent: "# Trace\n",
          timestamp: "2026-11-05T16:00:00Z",
          request: {
            runState,
            runId: "saved-run",
            attempt: 1,
            controller: "fixture",
            nextAction: "Inspect current controls.",
            resumePrompt: "Resume exact worker.",
            traceSummary: "Observation only.",
            evidence: "Retain failed evidence.",
          },
        });
        const actual = parseKanbanJsonContent(result.kanbanContent)!;
        expect(actual.currentLane).toBe(currentLane);
        expect(actual.ownerSession).toBe(saved.ownerSession);
        expect(actual.hitlGates).toEqual(saved.hitlGates);
        expect(actual.targetReturnLane).toBe("Integrate");
        expect(actual.forbiddenActions).toEqual(saved.forbiddenActions);
        expect(actual.transitions).toEqual(saved.transitions);
        expect(actual.scheduler?.stopRequested).toBe(true);
        expect(actual.scheduler?.pauseRequested).toBe(true);
        expect(actual.scheduler?.runState).toBe(runState);
      }
    },
  );
});
