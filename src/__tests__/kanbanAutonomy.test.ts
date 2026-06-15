import { describe, expect, it } from "vitest";
import { buildKanbanAutonomyPolicy } from "../lib/kanbanAutonomy";
import type { KanbanMetadata } from "../types";

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    modeType: "Kanban autonomous",
    autonomyLevel: "A2",
    ownerSession: null,
    lastUpdated: null,
    allowedActions: [],
    forbiddenActions: [],
    timeBudget: null,
    stopConditions: [],
    lanePersona: null,
    currentLane: "Coding",
    substate: "Ready",
    returnCount: 0,
    targetReturnLane: null,
    repos: ["repohub-gui"],
    baseBranch: "origin/main",
    featureBranch: "e0007-test",
    pr: null,
    deployTarget: "none",
    guardrails: [],
    handoffNextAction: null,
    handoffResumePrompt: null,
    handoffEvidence: null,
    transitions: [],
    pushback: null,
    scheduler: null,
    warnings: [],
    ...overrides,
  };
}

describe("kanbanAutonomy", () => {
  it("uses a neutral fallback label when no kanban.md mode is recorded", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: null,
      laneId: "coding",
    });

    expect(policy.modeLabel).toBe("No kanban.md mode recorded");
    expect(policy.modeLabel).not.toBe("Projection only");
  });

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
    expect(policy.levelName).toBe("Local implementation");
    expect(policy.lanePersona).toBe("Coder");
    expect(policy.timeBudgetLabel).toBe("45 min / $2");
    expect(policy.allowedActions).toContain("Edit code/docs in allowed scope");
    expect(policy.allowedActions).toContain("Use focused tests");
    expect(policy.forbiddenActions).toContain("Touch production deploy");
    expect(policy.stopConditions).toContain("Ask if branch mismatch appears");
    expect(policy.taskSpecificPolicy.allowedActions).toEqual(["Use focused tests"]);
    expect(policy.taskSpecificPolicy.forbiddenActions).toEqual(["Touch production deploy"]);
    expect(policy.taskSpecificPolicy.stopConditions).toEqual(["Ask if branch mismatch appears"]);
    expect(policy.compactSafetySummary).toContain("no deploys");
    expect(policy.handoffTemplate).toContain("changed files");
    expect(policy.handoffTemplate).toContain("validation run");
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
        "Integrate lane contains merge/build/deploy gates and requires operator approval.",
      ]),
    );
  });

  it("uses branch and PR readiness as read-only gates", () => {
    const policy = buildKanbanAutonomyPolicy({
      metadata: metadata({ autonomyLevel: "A3", currentLane: "Review/PR", pr: null }),
      laneId: "review-pr",
      branchPr: {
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
