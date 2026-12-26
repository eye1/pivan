import { describe, expect, it } from "vitest";
import { deriveKanbanBlockerPresentation } from "../features/kanban/model/kanbanBlockerPresentation";

describe("kanbanBlockerPresentation", () => {
  it("keeps actionable blockers once while classifying normal and diagnostic noise", () => {
    const presentation = deriveKanbanBlockerPresentation({
      workflowEligibilityReasons: [
        "Task creation is not finalized; finish creating checklist.md, plan.md, and trace.md before running it.",
        "Task run workflow-1 is already active.",
      ],
      dispatcherEligibilityReasons: [
        "A failed or needs-operator guardrail blocks dispatch.",
        "Workflow run workflow-1 is already active.",
        "Circuit breaker: 3 failed/no-progress dispatcher attempts require operator review.",
      ],
      autonomyGates: [
        "Failed guardrail blocks autonomous dispatch.",
        "Dirty working tree requires operator review before autonomous resume.",
        "Recorded feature branch does not match the active git root.",
      ],
      metadataWarnings: ["Recorded feature branch differs from the latest scan."],
    });

    expect(presentation.actionableBlockers).toEqual([
      "Task creation is not finalized; finish creating checklist.md, plan.md, and trace.md before running it.",
      "A failed or needs-operator guardrail blocks dispatch.",
      "Circuit breaker: 3 failed/no-progress dispatcher attempts require operator review.",
    ]);
    expect(presentation.normalStateReasons).toEqual([
      "Task run workflow-1 is already active.",
      "Workflow run workflow-1 is already active.",
    ]);
    expect(presentation.advancedDiagnostics).toEqual([
      "Dirty working tree requires operator review before autonomous resume.",
      "Recorded feature branch does not match the active git root.",
      "Recorded feature branch differs from the latest scan.",
    ]);
    expect(presentation.suppressedDuplicates).toEqual([
      "Failed guardrail blocks autonomous dispatch.",
    ]);
  });

  it("deduplicates semantic lane and autonomy gates while preserving resolution context", () => {
    const presentation = deriveKanbanBlockerPresentation({
      workflowEligibilityReasons: [],
      dispatcherEligibilityReasons: [
        "Integrate lane remains operator-only.",
        "Autonomy level must be A1 or higher.",
      ],
      autonomyGates: [
        "Integrate lane requires A3 end-to-end autonomy or guided operator control.",
        "A0/manual tasks cannot be dispatched autonomously.",
      ],
      metadataWarnings: [],
    });

    expect(presentation.actionableBlockers).toEqual([
      "Integrate lane remains operator-only.",
      "Autonomy level must be A1 or higher.",
    ]);
    expect(presentation.suppressedDuplicates).toEqual([
      "Integrate lane requires A3 end-to-end autonomy or guided operator control.",
      "A0/manual tasks cannot be dispatched autonomously.",
    ]);
  });

  it("deduplicates legacy Coding and current Implementation lane wording", () => {
    const presentation = deriveKanbanBlockerPresentation({
      workflowEligibilityReasons: ["Coding lane requires A2/A3 local implementation authority."],
      dispatcherEligibilityReasons: [],
      autonomyGates: ["Implementation lane requires A2/A3 local implementation authority."],
      metadataWarnings: [],
    });

    expect(presentation.actionableBlockers).toEqual([
      "Coding lane requires A2/A3 local implementation authority.",
    ]);
    expect(presentation.suppressedDuplicates).toEqual([
      "Implementation lane requires A2/A3 local implementation authority.",
    ]);
  });

  it("classifies only the three Done explanations as normal while retaining real gates", () => {
    const doneReasons = [
      "Task lifecycle status is not dispatchable: ✅ Done.",
      "Done lane remains operator-only.",
      "Task is already done; autonomous dispatch is not applicable.",
    ];
    const realGates = [
      "A failed or needs-operator guardrail blocks dispatch.",
      "Circuit breaker: 3 failed/no-progress dispatcher attempts require operator review.",
      "Workflow run workflow-1 needs operator review.",
      "Done lane requires security approval before archival.",
    ];
    const presentation = deriveKanbanBlockerPresentation({
      workflowEligibilityReasons: [],
      dispatcherEligibilityReasons: [...doneReasons.slice(0, 2), ...realGates],
      autonomyGates: [doneReasons[2]],
      metadataWarnings: [doneReasons[0], "Completion evidence warning."],
    });

    expect(presentation.actionableBlockers).toEqual(realGates);
    expect(presentation.normalStateReasons).toEqual(doneReasons);
    expect(presentation.advancedDiagnostics).toEqual([
      doneReasons[0],
      "Completion evidence warning.",
    ]);
  });

  it("treats a plain cancellation as normal without hiding actionable reasons", () => {
    const cancelled = "Task lifecycle status is not dispatchable: ❌ Cancelled.";
    const restrictions = [
      "Task lifecycle status is not dispatchable: ❌ Cancelled — approval required.",
      "Task lifecycle status is not dispatchable: 🔴 Blocked.",
      "Integrate lane remains operator-only.",
      "Task lifecycle status is not dispatchable: ✅ Done — approval required.",
    ];
    const presentation = deriveKanbanBlockerPresentation({
      workflowEligibilityReasons: ["Task is already done; autonomous dispatch is not applicable."],
      dispatcherEligibilityReasons: [cancelled, ...restrictions],
      autonomyGates: [],
      metadataWarnings: [cancelled],
    });

    expect(presentation.actionableBlockers).toEqual([
      "Task is already done; autonomous dispatch is not applicable.",
      ...restrictions,
    ]);
    expect(presentation.normalStateReasons).toEqual([cancelled]);
    expect(presentation.advancedDiagnostics).toEqual([cancelled]);
  });

  it("treats missing policy as normal Start initialization state", () => {
    const presentation = deriveKanbanBlockerPresentation({
      workflowEligibilityReasons: [],
      dispatcherEligibilityReasons: [],
      autonomyGates: ["No kanban.json autonomy policy recorded."],
      metadataWarnings: [],
    });

    expect(presentation.actionableBlockers).toEqual([]);
    expect(presentation.normalStateReasons).toEqual(["No kanban.json autonomy policy recorded."]);
  });
});
