import { describe, expect, it } from "vitest";
import {
  buildKanbanTransitionFiles,
  validateKanbanTransitionRequest,
  type KanbanTransitionRequest,
} from "../lib/kanbanTransition";
import type { KanbanMetadata } from "../types";
import { makeKanbanMetadata, makeTaskSummary } from "./factories";

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return makeKanbanMetadata({
    modeType: "Hybrid",
    autonomyLevel: "A2",
    ownerSession: "pi",
    lastUpdated: "2026-06-03T20:00:00Z",
    currentLane: "QA",
    substate: "Running",
    returnCount: 1,
    guardrails: [
      {
        label: "Tests passed",
        checked: false,
        status: null,
        group: null,
        evidence: null,
        reason: null,
        command: null,
      },
    ],
    handoffNextAction: "Run tests.",
    handoffResumePrompt: "Resume QA.",
    handoffEvidence: "trace.md",
    ...overrides,
  });
}

const baseRequest: KanbanTransitionRequest = {
  targetLane: "Review/PR",
  reason: "Guardrails passed.",
};

describe("kanbanTransition", () => {
  it("updates canonical JSON, preserves handoff fields, and appends a typed transition", () => {
    const task = makeTaskSummary({ id: "T143", slug: "transition-workflow" });
    const result = buildKanbanTransitionFiles({
      task,
      metadata: metadata(),
      existingKanbanContent: JSON.stringify(metadata()),
      existingTraceContent: "# Trace\n",
      request: baseRequest,
      timestamp: "2026-06-04 12:00",
    });
    const kanban = JSON.parse(result.kanbanContent) as KanbanMetadata;

    expect(kanban.currentLane).toBe("Review/PR");
    expect(kanban.substate).toBe("Ready");
    expect(kanban.returnCount).toBe(1);
    expect(kanban.handoffNextAction).toBe("Run tests.");
    expect(kanban.transitions[kanban.transitions.length - 1]).toEqual({
      at: "2026-06-04T12:00:00Z",
      phase: null,
      fromLane: "QA",
      toLane: "Review/PR",
      reason: "Guardrails passed.",
      evidence: null,
      nextAction: null,
    });
    expect(result.traceContent).toContain("### 2026-06-04 12:00 — Kanban transition");
  });

  it("requires and writes structured pushback for return transitions", () => {
    const request: KanbanTransitionRequest = {
      ...baseRequest,
      targetLane: "Coding",
      reason: "Smoke failed.",
      pushback: {
        failedCheck: "Dev smoke",
        observed: "Detail rail stayed open.",
        expected: "Detail rail closes.",
        repro: "Click Details then Close.",
        evidence: "screenshot.png",
        returnCriteria: "Close frees the rail space.",
      },
    };
    expect(validateKanbanTransitionRequest("QA", request)).toEqual([]);
    const result = buildKanbanTransitionFiles({
      task: makeTaskSummary({ id: "T143", slug: "transition-workflow" }),
      metadata: metadata({ currentLane: "QA", returnCount: 1 }),
      existingKanbanContent: null,
      existingTraceContent: "# Trace\n",
      request,
      timestamp: "2026-06-04 12:10",
    });
    const kanban = JSON.parse(result.kanbanContent) as KanbanMetadata;

    expect(result.isReturnTransition).toBe(true);
    expect(kanban.returnCount).toBe(2);
    expect(kanban.targetReturnLane).toBe("Coding");
    expect(result.traceContent).toContain("Kanban transition: QA → Implementation");
    expect(kanban.transitions[kanban.transitions.length - 1]?.toLane).toBe("Coding");
    expect(kanban.pushback?.failedCheck).toBe("Dev smoke");
    expect(result.traceContent).toContain("- Structured pushback: failed check `Dev smoke`");
  });

  it("rejects removed Plan and Analysis transition targets", () => {
    expect(
      validateKanbanTransitionRequest("QA", {
        ...baseRequest,
        targetLane: "Analysis" as KanbanTransitionRequest["targetLane"],
      }),
    ).toContain("Choose a target lane.");
    expect(
      validateKanbanTransitionRequest("Coding", {
        ...baseRequest,
        targetLane: "Plan" as KanbanTransitionRequest["targetLane"],
      }),
    ).toContain("Choose a target lane.");
  });

  it("validates missing pushback fields for return transitions", () => {
    const errors = validateKanbanTransitionRequest("Review/PR", {
      ...baseRequest,
      targetLane: "Coding",
      reason: "Review requested changes.",
      pushback: undefined,
    });
    expect(errors).toContain("Enter failed check.");
    expect(errors).toContain("Enter return criteria.");
  });

  it("writes canonical fallback handoff fields when metadata is missing them", () => {
    const existing = metadata({
      currentLane: "Coding",
      handoffNextAction: null,
      handoffResumePrompt: null,
      handoffEvidence: null,
    });
    const result = buildKanbanTransitionFiles({
      task: makeTaskSummary({ id: "T143", slug: "transition-workflow" }),
      metadata: existing,
      existingKanbanContent: JSON.stringify(existing),
      existingTraceContent: "# Trace\n",
      request: { targetLane: "QA", reason: "Implementation ready for guardrails." },
      timestamp: "2026-06-04 12:20",
    });
    const kanban = JSON.parse(result.kanbanContent) as KanbanMetadata;

    expect(kanban.substate).toBe("Ready");
    expect(kanban.handoffNextAction).toBe(
      "Continue QA after transition: Implementation ready for guardrails.",
    );
    expect(kanban.handoffResumePrompt).toContain("continue from QA");
    expect(result.traceContent).toContain("Kanban transition: Implementation → QA");
    expect(kanban.handoffEvidence).toContain("Kanban transition recorded at 2026-06-04 12:20");
  });
});
