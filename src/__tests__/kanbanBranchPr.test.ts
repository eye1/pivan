import { describe, expect, it } from "vitest";
import { buildKanbanBranchPrSnapshot } from "../lib/kanbanBranchPr";
import type { GitRepoStatus, KanbanMetadata } from "../types";

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    modeType: "Guided",
    autonomyLevel: "Manual",
    ownerSession: null,
    lastUpdated: null,
    currentLane: "Review/PR",
    substate: "Running",
    returnCount: 0,
    targetReturnLane: null,
    repos: ["repohub-gui"],
    baseBranch: "main",
    featureBranch: "e0007-t145",
    pr: "#5",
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

function gitStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/ws/repos/_worktrees/repohub-gui/e0007-t145",
    displayName: "repohub-gui / e0007-t145",
    rootKind: "feature-worktree",
    rootKindLabel: "Feature worktree",
    repoName: "repohub-gui",
    worktreeName: "e0007-t145",
    branch: "e0007-t145",
    upstream: "origin/e0007-t145",
    aheadBy: 1,
    behindBy: 0,
    files: [{ path: "/ws/file.ts", repoRelativePath: "file.ts", status: "M" }],
    ...overrides,
  };
}

describe("kanban branch/PR snapshots", () => {
  it("prefers the matching feature worktree over the canonical clone", () => {
    const canonical = gitStatus({
      repoRoot: "/ws/repos/repohub-gui",
      displayName: "repohub-gui",
      rootKind: "canonical-clone",
      rootKindLabel: "Canonical clone",
      worktreeName: null,
      branch: "main",
      upstream: "origin/main",
    });
    const worktree = gitStatus();

    const snapshot = buildKanbanBranchPrSnapshot(metadata(), [canonical, worktree]);

    expect(snapshot.matchedRootLabel).toBe(worktree.displayName);
    expect(snapshot.branchLabel).toBe(worktree.branch);
  });

  it("summarizes dirty state, PR metadata, tracking, and approval boundary", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      metadata({
        pr: "https://github.test/pr/5",
        prNumber: "5",
        prState: "clean",
        prCi: "green",
        prTaskLink: "epics/E0007/T145-branch-pr/v1/checklist.md",
      }),
      [
        gitStatus({
          aheadBy: 2,
          behindBy: 1,
          files: [
            { path: "/ws/a.ts", repoRelativePath: "a.ts", status: "M" },
            { path: "/ws/b.ts", repoRelativePath: "b.ts", status: "??" },
          ],
        }),
      ],
    );

    expect(snapshot.repoLabel).toBe("repohub-gui");
    expect(snapshot.prHref).toBe("https://github.test/pr/5");
    expect(snapshot.prNumberLabel).toBe("#5");
    expect(snapshot.prStateLabel).toBe("PR recorded · clean · CI green");
    expect(snapshot.prCiLabel).toBe("green");
    expect(snapshot.prTaskLinkLabel).toBe("epics/E0007/T145-branch-pr/v1/checklist.md");
    expect(snapshot.dirtyStateLabel).toBe("2 dirty files");
    expect(snapshot.matchedRootKindLabel).toBe("Feature worktree");
    expect(snapshot.aheadBehindLabel).toBe("ahead 2 · behind 1");
    expect(snapshot.targetConfidenceLabel).toContain("Matched recorded feature branch");
    expect(snapshot.approvalBoundaryLabel).toContain("Read-only");
  });

  it("degrades to manual metadata when no dirty git root matches", () => {
    const snapshot = buildKanbanBranchPrSnapshot(metadata({ pr: "pending" }), []);

    expect(snapshot.dirtyTone).toBe("unknown");
    expect(snapshot.dirtyStateLabel).toBe("No dirty root matched in current scan");
    expect(snapshot.prStateLabel).toBe("PR pending");
    expect(snapshot.prNumberLabel).toBe("—");
    expect(snapshot.prCiLabel).toBe("—");
    expect(snapshot.targetConfidenceLabel).toContain("manual or clean but unconfirmed");
  });
});
