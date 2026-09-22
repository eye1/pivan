import { describe, expect, it } from "vitest";
import { buildKanbanAutonomyPolicy } from "../features/kanban/model/kanbanAutonomy";
import type { KanbanMetadata } from "../shared/kanban";
import { makeKanbanMetadata } from "./factories/index";

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return makeKanbanMetadata({
    modeType: "Kanban autonomous",
    autonomyLevel: "A2",
    ...overrides,
  });
}

describe("kanbanAutonomy", () => {
  it("derives defaults and custom autonomy policy fields", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: metadata({
        allowedActions: ["Use focused tests"],
        forbiddenActions: ["Touch production deploy"],
        timeBudget: "45 min / $2",
        stopConditions: ["Ask if branch mismatch appears"],
        lanePersona: "Coder",
      }),
      laneId: "coding",
    });

    expect(policy.levelLabel).toBe("A2");
    expect(policy.taskSpecificPolicy.allowedActions).toEqual(["Use focused tests"]);
    expect(policy.taskSpecificPolicy.forbiddenActions).toEqual(["Touch production deploy"]);
    expect(policy.taskSpecificPolicy.stopConditions).toEqual(["Ask if branch mismatch appears"]);
    expect(policy.compactSafetySummary).toContain(
      "ordinary checked merge-triggered CI/CD follows selected HITL gates",
    );
    expect(policy.compactSafetySummary).toContain("no manual deploy/release/production mutation");
    expect(policy.canDispatchWhenSchedulerExists).toBe(true);
    expect(policy.controlState).toBe("placeholder");
    expect(policy.controlReason).toContain("bounded dispatcher workflow run");
  });

  it("filters generated one-click boilerplate out of task-specific policy exceptions", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: metadata({
        allowedActions: [
          "read task files; lock/activate the task; inspect and edit task/source files within task scope",
        ],
        forbiddenActions: [
          "deploy; protected branch changes; bypass failed guardrails; mark lifecycle Done without completion evidence",
        ],
        stopConditions: [
          "unclear task scope; unsafe branch state; validation failure needing judgment",
        ],
      }),
      laneId: "coding",
    });

    expect(policy.taskSpecificPolicy).toEqual({
      allowedActions: [],
      forbiddenActions: [],
      stopConditions: [],
    });
  });

  it("gates manual, failed guardrail, and unsafe lane states", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: metadata({
        modeType: "CLI operator guided",
        autonomyLevel: "A0",
        currentLane: "Integrate",
        guardrails: [
          {
            label: "Smoke passed",
            checked: false,
            status: "failed",
            group: "Smoke",
            evidence: "trace",
            reason: "failed",
            command: null,
          },
        ],
      }),
      laneId: "integrate",
    });

    expect(policy.canDispatchWhenSchedulerExists).toBe(false);
    expect(policy.controlState).toBe("needs-operator");
    expect(policy.gates).toEqual(
      expect.arrayContaining([
        "A0/manual tasks cannot be dispatched autonomously.",
        "Failed guardrail blocks autonomous dispatch.",
        "Integrate lane requires A3 end-to-end autonomy or guided operator control.",
      ]),
    );
  });

  it("allows A3 integrate dispatch without inventing a merge/deploy approval gate", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: metadata({ autonomyLevel: "A3", currentLane: "Integrate" }),
      laneId: "integrate",
    });

    expect(policy.canDispatchWhenSchedulerExists).toBe(true);
    expect(policy.gates).not.toContain(
      "Integrate lane requires A3 end-to-end autonomy or guided operator control.",
    );
  });

  it("uses branch and PR readiness as read-only gates", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: metadata({ autonomyLevel: "A3", currentLane: "Review/PR" }),
      laneId: "review-pr",
      branchPr: {
        repositoryRecords: [],
        repoLabel: "repohub-gui",
        baseBranch: "origin/main",
        featureBranch: "e0007-test",
        prLabel: "—",
        prHref: null,
        prNumberLabel: "—",
        prStateLabel: "No PR recorded",
        prCiLabel: "—",
        prTaskLinkLabel: "—",
        dirtyStateLabel: "2 dirty files",
        dirtyTone: "dirty",
        dirtyFileCount: 2,
        matchedRootLabel: "repohub-gui / other-branch",
        matchedRootKindLabel: "Feature worktree",
        branchLabel: "other-branch",
        upstreamLabel: null,
        aheadBehindLabel: null,
        targetConfidenceLabel:
          "Matched repo repohub-gui / other-branch, but current branch differs from recorded feature branch e0007-test.",
        approvalBoundaryLabel: "Read-only",
      },
    });

    expect(policy.canDispatchWhenSchedulerExists).toBe(false);
    expect(policy.gates).toEqual(
      expect.arrayContaining([
        "Dirty working tree requires operator review before autonomous resume.",
        "Recorded feature branch does not match the active git root.",
        "Review/PR lane needs PR metadata before autonomous PR-gate work.",
      ]),
    );
  });
});
