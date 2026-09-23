import { describe, expect, it } from "vitest";
import { buildKanbanBranchPrSnapshot } from "../features/kanban/model/kanbanBranchPr";
import type { GitRepoStatus } from "../shared/git";
import { makeKanbanMetadata } from "./factories/index";

function gitStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/ws/repos/_worktrees/repohub-gui/e0007-t0145",
    displayName: "repohub-gui / e0007-t0145",
    rootKind: "feature-worktree",
    rootKindLabel: "Feature worktree",
    repoName: "repohub-gui",
    worktreeName: "e0007-t0145",
    branch: "e0007-t0145",
    upstream: "origin/e0007-t0145",
    aheadBy: 1,
    behindBy: 0,
    files: [{ path: "/ws/file.ts", repoRelativePath: "file.ts", status: "M" }],
    ...overrides,
  };
}

const repository = {
  name: "repohub-gui",
  baseBranch: "main",
  featureBranch: "e0007-t0145",
  deployTarget: null,
  pullRequests: [
    {
      number: 5,
      url: "https://github.com/example-org/repohub-gui/pull/5",
      state: "clean",
      ci: "green",
      taskLink: "epics/E0007/T0145-branch-pr/checklist.md",
    },
  ],
};

describe("kanban branch/PR snapshots", () => {
  const metadata = makeKanbanMetadata({ repositories: [repository] });

  it("confirms observed clean roots without inventing upstream evidence", () => {
    const snapshot = buildKanbanBranchPrSnapshot(metadata, [
      gitStatus({ files: [], upstream: null }),
    ]);
    expect(snapshot.dirtyStateLabel).toBe("Working tree clean");
    expect(snapshot.dirtyFileCount).toBe(0);
    expect(snapshot.aheadBehindLabel).toBe("No upstream configured");
  });

  it.each(["main", "E0007-T0145", null])(
    "never substitutes contradictory actual branch %s",
    (branch) => {
      const snapshot = buildKanbanBranchPrSnapshot(metadata, [gitStatus({ branch, files: [] })]);
      expect(snapshot.dirtyStateLabel).toBe("Task worktree unavailable");
      expect(snapshot.matchedRootLabel).toBeNull();
      expect(snapshot.featureBranch).toBe(repository.featureBranch);
      expect(snapshot.prHref).toBe(repository.pullRequests[0].url);
    },
  );

  it("rejects ambiguous roots and similarly named repositories", () => {
    expect(
      buildKanbanBranchPrSnapshot(metadata, [gitStatus(), gitStatus({ repoRoot: "/other" })])
        .dirtyStateLabel,
    ).toContain("Ambiguous");
    expect(
      buildKanbanBranchPrSnapshot(metadata, [gitStatus({ repoName: "not-repohub-gui" })])
        .matchedRootLabel,
    ).toBeNull();
  });

  it("does not strip owner identity or aggregate multi-repo cleanliness", () => {
    const qualified = makeKanbanMetadata({
      repositories: [{ ...repository, name: "owner/repohub-gui" }],
    });
    expect(buildKanbanBranchPrSnapshot(qualified, [gitStatus()]).dirtyStateLabel).toBe(
      "Repository identity unconfirmed",
    );
    const multi = makeKanbanMetadata({
      repositories: [repository, { ...repository, name: "other" }],
    });
    expect(buildKanbanBranchPrSnapshot(multi, [gitStatus({ files: [] })]).dirtyTone).toBe(
      "unknown",
    );
    expect(buildKanbanBranchPrSnapshot(multi, [gitStatus()]).repositoryRecords).toHaveLength(2);
  });

  it("labels unambiguous no-feature matches as repository context only", () => {
    const noFeature = makeKanbanMetadata({
      repositories: [{ ...repository, featureBranch: null }],
    });
    expect(buildKanbanBranchPrSnapshot(noFeature, [gitStatus()]).targetConfidenceLabel).toContain(
      "Repository context only",
    );
    expect(
      buildKanbanBranchPrSnapshot(noFeature, [gitStatus(), gitStatus({ branch: "main" })])
        .dirtyTone,
    ).toBe("unknown");
    expect(buildKanbanBranchPrSnapshot(null, []).dirtyStateLabel).toBe(
      "Repository metadata unavailable",
    );
  });

  it.each(["unknown", "loading", "failed"] as const)(
    "does not infer clean or absent roots from %s scans",
    (phase) => {
      const snapshot = buildKanbanBranchPrSnapshot(metadata, [gitStatus({ files: [] })], {
        phase,
        error: "Permission denied",
      });
      expect(snapshot.dirtyTone).toBe("unknown");
      expect(snapshot.matchedRootLabel).toBeNull();
      expect(snapshot.dirtyStateLabel).not.toBe("Task worktree unavailable");
      if (phase === "failed") expect(snapshot.targetConfidenceLabel).toContain("Permission denied");
    },
  );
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

    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [repository] }),
      [canonical, worktree],
    );

    expect(snapshot.matchedRootLabel).toBe(worktree.displayName);
    expect(snapshot.branchLabel).toBe(worktree.branch);
  });

  it("summarizes typed PR metadata and keeps a single PR link clickable", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [repository] }),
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
    expect(snapshot.prHref).toBe("https://github.com/example-org/repohub-gui/pull/5");
    expect(snapshot.prNumberLabel).toBe("#5");
    expect(snapshot.prStateLabel).toBe("clean");
    expect(snapshot.prCiLabel).toBe("green");
    expect(snapshot.repositoryRecords[0].pullRequests[0]).toMatchObject({
      correlationLabel: "#5",
      stateLabel: "clean",
      ciLabel: "green",
    });
    expect(snapshot.prTaskLinkLabel).toBe("epics/E0007/T0145-branch-pr/checklist.md");
    expect(snapshot.dirtyStateLabel).toBe("2 dirty files");
    expect(snapshot.targetConfidenceLabel).toContain("Matched recorded feature branch");
  });

  it("preserves repository-to-branch-to-PR relationships for multiple records", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({
        repositories: [
          repository,
          {
            name: "pivan-workspace",
            baseBranch: "main",
            featureBranch: "task/t0145",
            deployTarget: null,
            pullRequests: [
              {
                number: 120,
                url: "https://github.com/example-org/pivan-workspace/pull/120",
                state: "open",
                ci: "pending",
                taskLink: "epics/E0007/T0145/checklist.md",
              },
              {
                number: 121,
                url: "https://github.com/example-org/pivan-workspace/pull/121",
                state: "merged",
                ci: "passed",
                taskLink: null,
              },
            ],
          },
        ],
      }),
      [],
    );

    expect(snapshot.repositoryRecords).toHaveLength(2);
    expect(snapshot.repositoryRecords[1].featureBranch).toBe("task/t0145");
    expect(snapshot.repositoryRecords[1].pullRequests.map((pr) => pr.numberLabel)).toEqual([
      "#120",
      "#121",
    ]);
    expect(snapshot.prLabel).toBe("3 PRs across 2 repos");
    expect(snapshot.prHref).toBeNull();
    expect(
      snapshot.repositoryRecords.flatMap((repo) =>
        repo.pullRequests.map((pr) => `${repo.repoLabel}:${pr.correlationLabel}`),
      ),
    ).toEqual(["repohub-gui:#5", "pivan-workspace:#120", "pivan-workspace:#121"]);
    expect(snapshot.repositoryRecords[1].pullRequests.map((pr) => pr.ciLabel)).toEqual([
      "pending",
      "passed",
    ]);
    expect(snapshot.repositoryRecords[1].pullRequests.map((pr) => pr.stateLabel)).toEqual([
      "open",
      "merged",
    ]);
  });

  it("keeps partial PR metadata separated with truthful placeholders", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({
        repositories: [
          {
            ...repository,
            pullRequests: [{ number: null, url: null, state: null, ci: null, taskLink: null }],
          },
        ],
      }),
      [],
    );

    expect(snapshot.repositoryRecords[0].pullRequests[0]).toMatchObject({
      label: "PR recorded",
      correlationLabel: "PR 1",
      stateLabel: "Not recorded",
      ciLabel: "Not recorded",
      taskLinkLabel: "—",
    });
    expect(snapshot.prStateLabel).toBe("—");
    expect(snapshot.prCiLabel).toBe("—");
  });

  it("degrades to manual metadata when no git root or PR matches", () => {
    const snapshot = buildKanbanBranchPrSnapshot(
      makeKanbanMetadata({ repositories: [{ ...repository, pullRequests: [] }] }),
      [],
    );

    expect(snapshot.dirtyTone).toBe("unknown");
    expect(snapshot.dirtyStateLabel).toBe("Task worktree unavailable");
    expect(snapshot.prStateLabel).toBe("No PR recorded");
    expect(snapshot.prNumberLabel).toBe("—");
    expect(snapshot.targetConfidenceLabel).toContain("Live branch state unconfirmed");
  });
});
