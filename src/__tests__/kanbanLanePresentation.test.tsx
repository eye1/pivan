import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { KanbanMetadata } from "../shared/kanban";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { deriveKanbanLaneExplanation } from "../features/kanban/model/kanbanLaneExplanation";
import { deriveKanbanBlockerPresentation } from "../features/kanban/model/kanbanBlockerPresentation";
import { buildKanbanAutonomyPolicy } from "../features/kanban/model/kanbanAutonomy";
import { buildKanbanBranchPrSnapshot } from "../features/kanban/model/kanbanBranchPr";
import { evaluateDispatcherEligibility } from "../features/kanban/domain/eligibility";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { makeKanbanMetadata, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { renderWithProviders } from "./test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

function scheduler(runState: NonNullable<KanbanMetadata["scheduler"]>["runState"]) {
  return {
    runState,
    runId: "workflow-fixture",
    attempt: 1,
    controller: null,
    taskPath: null,
    version: null,
    piSession: "fixture cockpit:9",
    piSessionName: null,
    piSessionPath: "/fixture/session.jsonl",
    continuationOf: null,
    executionModel: null,
    sessionCostUsd: null,
    started: null,
    lastHeartbeat: null,
    pauseRequested: null,
    stopRequested: null,
    stopReason: null,
    lastOutcome: null,
  } satisfies NonNullable<KanbanMetadata["scheduler"]>;
}

function project(metadata: KanbanMetadata | null, statusText = "🟡 In progress") {
  const task = makeTaskSummary({ kanban: metadata, statusText });
  const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
  const eligibility = evaluateDispatcherEligibility(task);
  const autonomy = buildKanbanAutonomyPolicy({
    metadata,
    laneId: card.laneId,
    branchPr: buildKanbanBranchPrSnapshot(metadata, []),
  });
  const presentation = deriveKanbanBlockerPresentation({
    context: card,
    workflowEligibilityReasons: [],
    dispatcherEligibilityReasons: eligibility.reasons,
    autonomyGates: autonomy.gates,
    metadataWarnings: metadata?.warnings ?? [],
  });
  return { card, eligibility, autonomy, presentation };
}

const missingPr = "Review/PR lane needs PR metadata before autonomous PR-gate work.";

describe("lane explanation and action scope (presentation is not enforcement)", () => {
  it.each(["QA", "Review/PR", "Integrate"] as const)(
    "explains explicit %s without invented authority",
    (currentLane) => {
      const { card } = project(
        makeKanbanMetadata({
          currentLane,
          substate: currentLane === "Review/PR" ? "PR open" : "Running",
          scheduler: scheduler("running"),
          handoffEvidence: "Alice approved deployment",
          transitions: [{ at: null, fromLane: "Intake", toLane: "Coding", reason: "Stale reason" }],
        }),
      );
      const result = deriveKanbanLaneExplanation(card);
      expect(card.laneSource).toBe("explicit");
      expect(result.basis).toContain("Recorded phase");
      expect(result.state).toContain("Execution state: running");
      expect(result.provenance).toContain("unavailable");
      expect(result.provenance).not.toMatch(/Alice|Stale reason/);
      expect(result.rules).toContain("Progress does not move cards");
    },
  );

  it("labels a matching latest transition as reported, never an actor or approval", () => {
    const { card } = project(
      makeKanbanMetadata({
        currentLane: "QA",
        transitions: [{ at: null, fromLane: "Coding", toLane: "QA", reason: "Ready for smoke" }],
      }),
    );
    expect(deriveKanbanLaneExplanation(card).provenance).toContain(
      "Reported reason: Ready for smoke",
    );
    expect(deriveKanbanLaneExplanation(card).provenance).toContain("Actor is not recorded");
  });

  it("explains fallback, contradiction and canonical terminal override", () => {
    const fallback = project(null).card;
    expect(fallback.laneSource).toBe("derived");
    expect(deriveKanbanLaneExplanation(fallback).basis).toContain("Fallback / canonical status");
    const conflict = project(
      makeKanbanMetadata({ currentLane: "QA", scheduler: scheduler("failed") }),
    ).card;
    expect(conflict.laneSource).toBe("derived");
    expect(deriveKanbanLaneExplanation(conflict).basis).toContain("Running phase conflicts");
    const done = project(makeKanbanMetadata({ currentLane: "QA" }), "✅ Done").card;
    expect(done.laneId).toBe("done");
    expect(deriveKanbanLaneExplanation(done).basis).toContain("terminal task status overrides");
  });

  it.each(["PR open", "Runner merge pending"])(
    "requires evidence for definite %s work without changing autonomy",
    (substate) => {
      const { presentation, autonomy } = project(
        makeKanbanMetadata({
          currentLane: "Review/PR",
          substate,
          scheduler: scheduler("running"),
        }),
      );
      expect(presentation.actionableBlockers.join(" ")).toContain(
        "PR-work state has no PR metadata",
      );
      expect(presentation.rawDiagnostics).toContain(`autonomy-gate: ${missingPr}`);
      expect(autonomy.gates).toContain(missingPr);
      expect(autonomy.canDispatchWhenSchedulerExists).toBe(false);
    },
  );

  it.each([
    ["Needs operator", "needs-operator"],
    ["Blocked", "blocked"],
    ["Validation failed", "failed"],
    ["CI failed", "failed"],
    ["Validation failed", null],
    ["Done evidence pending", "succeeded"],
    [null, null],
  ] as const)(
    "makes PR prerequisites conditional in %s without claiming the hold cause",
    (substate, runState) => {
      const { presentation, autonomy } = project(
        makeKanbanMetadata({
          currentLane: "Review/PR",
          substate,
          scheduler: scheduler(runState),
        }),
      );
      expect(presentation.contextualReasons.join(" ")).toContain("does not establish the cause");
      expect(presentation.actionableBlockers.join(" ")).not.toContain(
        "PR-work state has no PR metadata",
      );
      if ((runState && runState !== "succeeded") || substate === "Validation failed") {
        expect(presentation.actionableBlockers.join(" ")).toContain("Recorded execution hold");
      }
      expect(autonomy.gates).toContain(missingPr);
    },
  );

  it.each(["OPEN", "MERGED"])(
    "does not manufacture missing evidence for mixed repositories with a %s PR",
    (state) => {
      const metadata = makeKanbanMetadata({
        currentLane: "Review/PR",
        substate: state === "MERGED" ? "Done evidence pending" : "PR open",
        scheduler: scheduler(state === "MERGED" ? "succeeded" : "running"),
      });
      metadata.repositories.push({
        name: "second",
        baseBranch: "main",
        featureBranch: "task",
        deployTarget: null,
        pullRequests: [
          {
            number: 42,
            url: "https://github.com/owner/repo/pull/42",
            state,
            ci: "passed",
            taskLink: null,
          },
        ],
      });
      const { presentation, autonomy } = project(metadata);
      expect(autonomy.gates).not.toContain(missingPr);
      expect(presentation.contextualReasons.join(" ")).not.toContain("PR prerequisite");
    },
  );

  it.each(["A2", "A3"])(
    "scopes Integrate admission during an active %s run; preserves every decision",
    (autonomyLevel) => {
      const metadata = makeKanbanMetadata({
        currentLane: "Integrate",
        autonomyLevel,
        scheduler: scheduler("running"),
      });
      const before = structuredClone(metadata);
      const { eligibility, autonomy, presentation } = project(metadata);
      expect(eligibility.eligible).toBe(false);
      expect(eligibility.reasons).toContain("Integrate lane remains operator-only.");
      expect(presentation.contextualReasons.join(" ")).toContain(
        "does not order the existing worker to stop",
      );
      expect(presentation.actionableBlockers.join(" ")).not.toContain("operator-only");
      expect(autonomy.canDispatchWhenSchedulerExists).toBe(autonomyLevel === "A3");
      if (autonomyLevel === "A2")
        expect(presentation.actionableBlockers.join(" ")).toContain("requires A3");
      expect(metadata).toEqual(before);
    },
  );

  it("retains non-running admission restrictions and selected human gates", () => {
    const { presentation, eligibility } = project(
      makeKanbanMetadata({
        currentLane: "Integrate",
        hitlGates: { reviewPr: true, deployRelease: true, qaManualSmoke: true },
      }),
    );
    expect(eligibility.eligible).toBe(false);
    expect(presentation.actionableBlockers.join(" ")).toContain(
      "A new dispatcher Start is restricted",
    );
    expect(presentation.actionableBlockers.join(" ")).toContain(
      "Selected human gate — deploy/release",
    );
    expect(presentation.contextualReasons.join(" ")).toContain("PR review before merge");
    expect(presentation.contextualReasons.join(" ")).toContain("QA/manual smoke");
  });

  it("deduplicates only exact same-source reasons, retaining unknown and distinct safety scopes", () => {
    const result = deriveKanbanBlockerPresentation({
      workflowEligibilityReasons: [],
      metadataWarnings: [],
      dispatcherEligibilityReasons: [
        "Integrate lane requires security review.",
        "Integrate lane requires security review.",
        "Integrate lane requires operator admission.",
      ],
      autonomyGates: ["Integrate lane requires security review.", "Unknown safety refusal."],
    });
    expect(result.actionableBlockers).toHaveLength(4);
    expect(result.suppressedDuplicates).toEqual(["Integrate lane requires security review."]);
    expect(result.rawDiagnostics).toHaveLength(5);
  });
});

describe.each(["kanban", "cockpit"] as const)("%s contextual details", (mode) => {
  it("shows an accessible explanation and conditional prerequisite while retaining the actual hold", () => {
    const { card } = project(
      makeKanbanMetadata({
        currentLane: "Review/PR",
        substate: "Validation failed",
        scheduler: scheduler("failed"),
        handoffNextAction: "Repair the failing test.",
      }),
    );
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    fireEvent.click(screen.getByText("Why this lane?"));
    expect(screen.getByLabelText("Lane explanation")).toHaveAttribute("open");
    expect(
      within(screen.getByLabelText("Lane explanation")).getByText(
        /Recorded substate: Validation failed/,
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByLabelText("Current blockers and gates")).getByText(
        /Recorded execution hold: failed \(substate: Validation failed\)/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Conditional and other-action restrictions").textContent,
    ).toContain("Conditional PR prerequisite");
    fireEvent.click(screen.getByText("Raw transitions and warnings"));
    expect(screen.getByLabelText("Raw policy diagnostics").textContent).toContain(missingPr);
  });

  it("does not invite a duplicate worker or imply all-clear for active Integrate", () => {
    const { card } = project(
      makeKanbanMetadata({ currentLane: "Integrate", scheduler: scheduler("running") }),
    );
    renderWithProviders(
      <KanbanTaskDetailContent
        card={card}
        mode={mode}
        onOpenArtifact={vi.fn()}
        onResumeDispatcher={vi.fn()}
        liveCockpitSessionIds={[9]}
        localResumeSessionPath="/fixture/session.jsonl"
      />,
    );
    expect(screen.getByText(/No current-action blocker identified/)).toBeInTheDocument();
    expect(
      screen.getByLabelText("Conditional and other-action restrictions").textContent,
    ).toContain("including at A3");
    expect(screen.queryByRole("button", { name: "Resume task run" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
  });

  it("shows PR evidence repair and a saved review gate together", () => {
    const { card } = project(
      makeKanbanMetadata({
        currentLane: "Review/PR",
        substate: "PR open",
        scheduler: scheduler("running"),
        hitlGates: { reviewPr: true, qaManualSmoke: false },
      }),
    );
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    const blockers = screen.getByLabelText("Current blockers and gates");
    expect(blockers.textContent).toContain("PR-work state has no PR metadata");
    expect(blockers.textContent).toContain("Selected human gate — PR review before merge");
  });
});
