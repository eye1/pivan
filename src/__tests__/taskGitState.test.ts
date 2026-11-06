import { describe, expect, it } from "vitest";
import { buildTaskGitStateView, taskComparisonRoots } from "../features/git/domain/taskGitState";
import type { GitRepoStatus } from "../shared/git";
import type { KanbanMetadata } from "../shared/kanban";
import { makeKanbanMetadata } from "./factories/index";

function repoStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/worktrees/pivan/e0005-t0842-cockpit-task-git-state-tab",
    displayName: "pivan / e0005-t0842-cockpit-task-git-state-tab",
    rootKind: "feature-worktree",
    rootKindLabel: "Feature worktree",
    repoName: "pivan",
    worktreeName: "e0005-t0842-cockpit-task-git-state-tab",
    branch: "e0005-t0842-cockpit-task-git-state-tab",
    upstream: "origin/main",
    aheadBy: 0,
    behindBy: 0,
    files: [
      {
        path: "/worktrees/pivan/e0005-t0842-cockpit-task-git-state-tab/src/App.tsx",
        repoRelativePath: "src/App.tsx",
        status: "M",
      },
    ],
    ...overrides,
  };
}

function metadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return makeKanbanMetadata({
    repositories: [
      {
        name: "pivan",
        baseBranch: "main",
        featureBranch: "e0005-t0842-cockpit-task-git-state-tab",
        deployTarget: null,
        pullRequests: [],
      },
    ],
    ...overrides,
  });
}

describe("task git-state matching", () => {
  it("returns loading until the existing multi-repo git status is available", () => {
    expect(buildTaskGitStateView(metadata(), null, false)).toEqual({
      status: "loading",
      changedFileCount: 0,
      repos: [],
    });
  });

  it("does not guess from dirty repos when task metadata is missing", () => {
    expect(
      buildTaskGitStateView(makeKanbanMetadata({ repositories: [] }), [repoStatus()], false),
    ).toEqual({
      status: "no-task-repos",
      changedFileCount: 0,
      repos: [],
    });
  });

  it("matches the recorded feature worktree and counts dirty files", () => {
    const view = buildTaskGitStateView(
      metadata(),
      [
        repoStatus({
          repoRoot: "/repositories/pivan",
          displayName: "pivan",
          rootKind: "canonical-clone",
          rootKindLabel: "Canonical clone",
          worktreeName: null,
          branch: "main",
          files: [],
        }),
        repoStatus(),
      ],
      false,
    );

    expect(view.status).toBe("dirty");
    expect(view.changedFileCount).toBe(1);
    expect(view.repos.map((repo) => repo.rootKind)).toEqual(["feature-worktree"]);
  });

  it("fails closed when a recorded feature branch differs from the scanned branch", () => {
    const view = buildTaskGitStateView(
      metadata(),
      [
        repoStatus({
          branch: "some-other-branch",
          worktreeName: "some-other-branch",
        }),
      ],
      false,
    );

    expect(view.status).toBe("no-match");
    expect(view.changedFileCount).toBe(0);
  });

  it("rejects duplicate roots, branch case mismatches and a renamed branch in the old worktree", () => {
    const duplicate = repoStatus({ repoRoot: "/another/root" });
    expect(taskComparisonRoots(metadata(), [repoStatus(), duplicate])).toEqual([]);
    expect(
      taskComparisonRoots(metadata(), [repoStatus({ branch: repoStatus().branch!.toUpperCase() })]),
    ).toEqual([]);
    expect(taskComparisonRoots(metadata(), [repoStatus({ branch: "renamed" })])).toEqual([]);
    expect(taskComparisonRoots(metadata(), [repoStatus({ branch: null })])).toHaveLength(1);
    expect(taskComparisonRoots(metadata(), [repoStatus({ files: [] })])).toEqual([
      { root: repoStatus().repoRoot, base: "main", feature: repoStatus().branch },
    ]);
  });

  it("reports clean when the matched task root has no changed files", () => {
    const view = buildTaskGitStateView(metadata(), [repoStatus({ files: [] })], false);

    expect(view.status).toBe("clean");
    expect(view.changedFileCount).toBe(0);
    expect(view.repos).toHaveLength(1);
  });

  it("handles multiple repositories without hiding a matched dirty root", () => {
    const view = buildTaskGitStateView(
      metadata({
        repositories: [
          {
            name: "pivan",
            baseBranch: "main",
            featureBranch: "e0005-t0842-cockpit-task-git-state-tab",
            deployTarget: null,
            pullRequests: [],
          },
          {
            name: "docs-site",
            baseBranch: "main",
            featureBranch: "t0842-docs-site",
            deployTarget: null,
            pullRequests: [],
          },
        ],
      }),
      [
        repoStatus(),
        repoStatus({
          repoRoot: "/worktrees/docs-site/t0842-docs-site",
          displayName: "docs-site / t0842-docs-site",
          repoName: "docs-site",
          worktreeName: "t0842-docs-site",
          branch: "t0842-docs-site",
          files: [
            {
              path: "/worktrees/docs-site/t0842-docs-site/a.md",
              repoRelativePath: "a.md",
              status: "??",
            },
            {
              path: "/worktrees/docs-site/t0842-docs-site/b.md",
              repoRelativePath: "b.md",
              status: "M",
            },
          ],
        }),
      ],
      false,
    );

    expect(view.status).toBe("dirty");
    expect(view.changedFileCount).toBe(3);
    expect(view.repos.map((repo) => repo.repoName)).toEqual(["pivan", "docs-site"]);
  });
});
