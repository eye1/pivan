import { describe, expect, it } from "vitest";
import {
  buildKanbanTransitionFiles,
  validateKanbanTransitionRequest,
  type KanbanTransitionRequest,
} from "../lib/kanbanTransition";
import { makeTaskSummary } from "./factories";
import type { KanbanMetadata } from "../types";

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    modeType: "Hybrid",
    autonomyLevel: "A2",
    ownerSession: "pi",
    lastUpdated: "2026-06-03 20:00",
    currentLane: "QA",
    substate: "Running",
    returnCount: 1,
    targetReturnLane: null,
    repos: ["repohub-gui"],
    baseBranch: "origin/main",
    featureBranch: "e0007-test",
    pr: "#1",
    deployTarget: "none",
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
    transitions: [],
    pushback: null,
    scheduler: null,
    warnings: [],
    ...overrides,
  };
}

const baseRequest: KanbanTransitionRequest = {
  targetLane: "Review/PR",
  substate: "Ready",
  reason: "Guardrails passed.",
  nextAction: "Open PR review.",
  resumePrompt: "Review the PR evidence.",
  evidence: "Trace entry 12:00.",
};

describe("kanbanTransition", () => {
  it("updates kanban lane, handoff, transition history, and trace", () => {
    const task = makeTaskSummary({ id: "T143", slug: "transition-workflow" });
    const existingKanban = `# Kanban Metadata — T143

## Mode

**Type:** Hybrid
**Last updated:** 2026-06-03 20:00

## Lane

**Current lane:** QA
**Substate:** Running
**Return count:** 1
**Target return lane:** none

## Handoff

**Next action:** Run tests.
**Resume prompt:** Resume QA.
**Evidence:** trace.md

## Transitions
`;

    const result = buildKanbanTransitionFiles({
      task,
      metadata: metadata(),
      existingKanbanContent: existingKanban,
      existingTraceContent: "# Trace\n",
      request: baseRequest,
      timestamp: "2026-06-04 12:00",
    });

    expect(result.kanbanContent).toContain("**Current lane:** Review/PR");
    expect(result.kanbanContent).toContain("**Substate:** Ready");
    expect(result.kanbanContent).toContain("**Return count:** 1");
    expect(result.kanbanContent).toContain("**Next action:** Open PR review.");
    expect(result.kanbanContent).toContain(
      "- 2026-06-04 12:00 — QA → Review/PR — Guardrails passed.",
    );
    expect(result.traceContent).toContain("### 2026-06-04 12:00 — Kanban transition");
    expect(result.traceContent).toContain("- Handoff next action: Open PR review.");
  });

  it("requires and writes structured pushback for return transitions", () => {
    const task = makeTaskSummary({ id: "T143", slug: "transition-workflow" });
    const request: KanbanTransitionRequest = {
      ...baseRequest,
      targetLane: "Coding",
      substate: "Returned",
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
      task,
      metadata: metadata({ currentLane: "QA", returnCount: 1 }),
      existingKanbanContent: null,
      existingTraceContent: "# Trace\n",
      request,
      timestamp: "2026-06-04 12:10",
    });

    expect(result.isReturnTransition).toBe(true);
    expect(result.kanbanContent).toContain("**Return count:** 2");
    expect(result.kanbanContent).toContain("**Target return lane:** Coding");
    expect(result.kanbanContent).toContain("## Pushback");
    expect(result.kanbanContent).toContain("**Failed check:** Dev smoke");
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
      substate: "Returned",
      reason: "Review requested changes.",
      pushback: undefined,
    });

    expect(errors).toContain("Enter failed check.");
    expect(errors).toContain("Enter return criteria.");
  });
});
