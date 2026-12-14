import { describe, expect, it } from "vitest";
import { taskComparisonBadge, comparisonCategoryPaths } from "../features/git/domain/taskGitState";
import { comparisonOpened } from "../features/git/state/gitSlice";
import type { GitComparison, GitComparisonEntry } from "../shared/git";
import { createTestStore, makeKanbanMetadata } from "./factories";

const repository = {
  name: "one",
  baseBranch: "main",
  featureBranch: "feature",
  deployTarget: null,
  pullRequests: [],
};
const metadata = makeKanbanMetadata({ repositories: [repository] });
const roots = [{ root: "/one", base: "main", feature: "feature" }];
const entry = (path: string, scope: GitComparisonEntry["scope"]): GitComparisonEntry => ({
  path,
  oldPath: path === "renamed" ? "old-name" : null,
  status: "M",
  scope,
});
function observation(overrides: Partial<GitComparison> = {}): GitComparison {
  return {
    root: "/one",
    branch: "feature",
    head: "head",
    target: {
      repository: "o/r",
      reference: "main",
      source: "PR #1",
      confirmed: true,
      sha: "s",
      mergeBase: "m",
    },
    metadataPaths: [],
    branchError: null,
    branchEntries: [entry("same", "branch"), entry("renamed", "branch")],
    localEntries: [entry("same", "staged"), entry("same", "unstaged")],
    branchLimited: false,
    localLimited: false,
    observedAt: 1,
    ...overrides,
  };
}
function context(overrides: Partial<ReturnType<typeof baseContext>> = {}) {
  return {
    ...baseContext(),
    observations: [observation()],
    revision: 1,
    dirtyRoots: {},
    refreshTarget: false,
    ...overrides,
  };
}
function baseContext() {
  const store = createTestStore();
  store.dispatch(comparisonOpened("ctx"));
  return store.getState().git.comparisonContexts.ctx;
}

describe("task comparison badge", () => {
  it("sums unique paths per category and root, including overlaps and rename destinations", () => {
    expect(comparisonCategoryPaths(observation().localEntries)).toEqual(["same"]);
    expect(taskComparisonBadge(metadata, roots, context(), false)).toBe("3");
    const two = makeKanbanMetadata({ repositories: [repository, { ...repository, name: "two" }] });
    expect(
      taskComparisonBadge(
        two,
        [...roots, { ...roots[0], root: "/two" }],
        context({ observations: [observation(), observation({ root: "/two" })] }),
        false,
      ),
    ).toBe("6");
    expect(
      taskComparisonBadge(
        makeKanbanMetadata({ repositories: [repository, repository] }),
        roots,
        context(),
        false,
      ),
    ).toBe("3");
  });
  it("distinguishes pending, incomplete, last-known, unavailable and proven zero", () => {
    expect(taskComparisonBadge(metadata, roots, undefined, false)).toBe("Checking");
    expect(
      taskComparisonBadge(metadata, roots, context({ targetRequestId: "pending" }), false),
    ).toBe("3 · Last-known");
    expect(
      taskComparisonBadge(
        metadata,
        roots,
        context({ observations: [observation({ branchLimited: true })] }),
        false,
      ),
    ).toBe("3+");
    expect(
      taskComparisonBadge(
        metadata,
        roots,
        context({ observations: [observation({ branchError: "offline" })] }),
        false,
      ),
    ).toBe("3 · Last-known / incomplete");
    expect(taskComparisonBadge(metadata, [], context({ observations: [] }), false)).toBe(
      "Unavailable",
    );
    expect(
      taskComparisonBadge(
        metadata,
        roots,
        context({ observations: [observation({ localEntries: [], branchEntries: [] })] }),
        false,
      ),
    ).toBeNull();
    expect(
      taskComparisonBadge(
        metadata,
        roots,
        context({
          observations: [
            observation({
              localEntries: [],
              branchEntries: [],
              target: null,
              branchError: "offline",
            }),
          ],
        }),
        false,
      ),
    ).toBe("Unavailable");
    expect(
      taskComparisonBadge(
        metadata,
        roots,
        context({
          observations: [
            observation({
              target: {
                ...observation().target!,
                confirmed: false,
                source: "Recorded base · unpublished branch",
              },
            }),
          ],
        }),
        false,
      ),
    ).toBe("3");
  });
});
