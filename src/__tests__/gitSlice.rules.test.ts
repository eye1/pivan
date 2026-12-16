import { describe, it, expect } from "vitest";
import { gitSlice } from "../features/git/state/gitSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { GitComparisonEntry, GitRepoStatus } from "../shared/git";
import { createTestStore, makeWorkspaceSummary } from "./factories";

const { reducer, actions } = gitSlice;
type GitState = ReturnType<typeof gitSlice.getInitialState>;

function makeRepoStatus(
  overrides: Pick<GitRepoStatus, "repoRoot" | "files"> & Partial<GitRepoStatus>,
): GitRepoStatus {
  const name = overrides.repoRoot.split("/").pop() ?? overrides.repoRoot;
  return {
    displayName: name,
    rootKind: "canonical-clone",
    rootKindLabel: "Canonical clone",
    repoName: name,
    worktreeName: null,
    branch: "main",
    upstream: null,
    aheadBy: null,
    behindBy: null,
    ...overrides,
  };
}

function makeState(overrides: Partial<GitState> = {}): GitState {
  return {
    ...gitSlice.getInitialState(),
    allReposGitStatus: null,
    selectedDiffPath: null,
    diffOriginalContent: null,
    diffModifiedContent: null,
    isLoadingAllReposGitStatus: false,
    isLoadingDiff: false,
    diffRequestId: null,
    diffNotice: null,
    pendingGitSyncPaths: [],
    isGitSyncRunning: false,
    lastGitSyncAttemptAt: null,
    currentGitSyncDiagnostic: null,
    ...overrides,
  };
}

describe("gitSlice — initial state", () => {
  it("has null status fields and false loading flags", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.allReposGitStatus).toBeNull();
    expect(state.selectedDiffPath).toBeNull();
    expect(state.diffOriginalContent).toBeNull();
    expect(state.diffModifiedContent).toBeNull();
    expect(state.isLoadingAllReposGitStatus).toBe(false);
    expect(state.isLoadingDiff).toBe(false);
    expect(state.diffNotice).toBeNull();
    expect(state.pendingGitSyncPaths).toEqual([]);
    expect(state.isGitSyncRunning).toBe(false);
    expect(state.lastGitSyncAttemptAt).toBeNull();
    expect(state.currentGitSyncDiagnostic).toBeNull();
  });
});

describe("gitSlice — multi-repo status actions", () => {
  it("allReposGitLoadStarted sets multi-repo loading", () => {
    const state = reducer(undefined, actions.allReposGitLoadStarted());
    expect(state.isLoadingAllReposGitStatus).toBe(true);
  });

  it("allReposGitStatusLoaded stores repo groups and picks the first file when nothing is selected", () => {
    const statuses = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        files: [{ path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
      }),
      makeRepoStatus({
        repoRoot: "/repo-b",
        files: [{ path: "/repo-b/b.ts", repoRelativePath: "b.ts", status: "??" as const }],
      }),
    ];
    const state = reducer(undefined, actions.allReposGitStatusLoaded(statuses));
    expect(state.allReposGitStatus).toEqual(statuses);
    expect(state.isLoadingAllReposGitStatus).toBe(false);
    expect(state.selectedDiffPath).toBe("/repo-a/a.ts");
  });

  it("keeps selectedDiffPath when the selected file still exists in another repo group", () => {
    const statuses = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        files: [{ path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
      }),
      makeRepoStatus({
        repoRoot: "/repo-b",
        files: [{ path: "/repo-b/b.ts", repoRelativePath: "b.ts", status: "M" as const }],
      }),
    ];
    const state = reducer(
      makeState({ selectedDiffPath: "/repo-b/b.ts" }),
      actions.allReposGitStatusLoaded(statuses),
    );
    expect(state.selectedDiffPath).toBe("/repo-b/b.ts");
  });

  it("falls back to the first available file when the selected file disappears", () => {
    const statuses = [
      makeRepoStatus({
        repoRoot: "/repo-b",
        files: [{ path: "/repo-b/b.ts", repoRelativePath: "b.ts", status: "M" as const }],
      }),
    ];
    const state = reducer(
      makeState({ selectedDiffPath: "/repo-a/deleted.ts" }),
      actions.allReposGitStatusLoaded(statuses),
    );
    expect(state.selectedDiffPath).toBe("/repo-b/b.ts");
  });

  it("clears selectedDiffPath when no repos have changes", () => {
    const state = reducer(
      makeState({ selectedDiffPath: "/repo-a/old.ts" }),
      actions.allReposGitStatusLoaded([]),
    );
    expect(state.selectedDiffPath).toBeNull();
  });

  it("does not replace allReposGitStatus reference when scan returns identical data", () => {
    const statuses = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        files: [{ path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
      }),
    ];
    const before = reducer(undefined, actions.allReposGitStatusLoaded(statuses));
    const after = reducer(before, actions.allReposGitStatusLoaded(statuses));
    expect(after.allReposGitStatus).toBe(before.allReposGitStatus);
    expect(after.isLoadingAllReposGitStatus).toBe(false);
  });

  it("replaces allReposGitStatus when displayed repo metadata changes", () => {
    const base = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        branch: "main",
        files: [{ path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
      }),
    ];
    const updated = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        branch: "feature",
        files: [{ path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
      }),
    ];
    const before = reducer(undefined, actions.allReposGitStatusLoaded(base));
    const after = reducer(before, actions.allReposGitStatusLoaded(updated));
    expect(after.allReposGitStatus).not.toBe(before.allReposGitStatus);
  });

  it("replaces allReposGitStatus when a file status code changes", () => {
    const base = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        files: [{ path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
      }),
    ];
    const updated = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        files: [{ path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "??" as const }],
      }),
    ];
    const before = reducer(undefined, actions.allReposGitStatusLoaded(base));
    const after = reducer(before, actions.allReposGitStatusLoaded(updated));
    expect(after.allReposGitStatus).not.toBe(before.allReposGitStatus);
    expect(after.allReposGitStatus).toEqual(updated);
  });

  it("replaces allReposGitStatus when a new file is added", () => {
    const base = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        files: [{ path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "M" as const }],
      }),
    ];
    const updated = [
      makeRepoStatus({
        repoRoot: "/repo-a",
        files: [
          { path: "/repo-a/a.ts", repoRelativePath: "a.ts", status: "M" as const },
          { path: "/repo-a/b.ts", repoRelativePath: "b.ts", status: "??" as const },
        ],
      }),
    ];
    const before = reducer(undefined, actions.allReposGitStatusLoaded(base));
    const after = reducer(before, actions.allReposGitStatusLoaded(updated));
    expect(after.allReposGitStatus).not.toBe(before.allReposGitStatus);
  });

  it("allReposGitStatusLoadFailed clears multi-repo loading", () => {
    const state = reducer(
      makeState({ isLoadingAllReposGitStatus: true }),
      actions.allReposGitStatusLoadFailed(),
    );
    expect(state.isLoadingAllReposGitStatus).toBe(false);
  });
});

describe("gitSlice — diff actions", () => {
  it("gitDiffLoadStarted sets loading flag, selected path, and clears notice", () => {
    const state = reducer(
      makeState({ diffNotice: "previous error" }),
      actions.gitDiffLoadStarted({ path: "/repo/a.ts", requestId: "read-1" }),
    );
    expect(state.isLoadingDiff).toBe(true);
    expect(state.selectedDiffPath).toBe("/repo/a.ts");
    expect(state.diffNotice).toBeNull();
  });

  it("gitDiffLoaded stores diff content and clears loading", () => {
    const state = reducer(
      makeState({ selectedDiffPath: "/repo/a.ts", isLoadingDiff: true, diffRequestId: "read-1" }),
      actions.gitDiffLoaded({
        path: "/repo/a.ts",
        original: "old content",
        modified: "new content",
        requestId: "read-1",
        notice: null,
      }),
    );
    expect(state.diffOriginalContent).toBe("old content");
    expect(state.diffModifiedContent).toBe("new content");
    expect(state.isLoadingDiff).toBe(false);
  });

  it("gitDiffLoadFailed clears loading flag and sets notice", () => {
    const state = reducer(
      makeState({ selectedDiffPath: "/repo/a.ts", diffRequestId: "read-1", isLoadingDiff: true }),
      actions.gitDiffLoadFailed({
        path: "/repo/a.ts",
        requestId: "read-1",
        message: "connection timeout",
      }),
    );
    expect(state.isLoadingDiff).toBe(false);
    expect(state.diffNotice).toBe("connection timeout");
  });

  it("gitDiffPathSelected sets the selected path and clears diff content + notice", () => {
    const state = reducer(
      makeState({
        selectedDiffPath: "/old.ts",
        diffOriginalContent: "old",
        diffModifiedContent: "new",
        diffNotice: "stale",
      }),
      actions.gitDiffPathSelected("/new.ts"),
    );
    expect(state.selectedDiffPath).toBe("/new.ts");
    expect(state.diffOriginalContent).toBeNull();
    expect(state.diffModifiedContent).toBeNull();
    expect(state.diffNotice).toBeNull();
  });

  it("ignores stale successes and failures, retains data on the current failed refresh", () => {
    const current = makeState({
      selectedDiffPath: "/a.ts",
      diffRequestId: "latest",
      isLoadingDiff: true,
      diffOriginalContent: "head",
      diffModifiedContent: "working",
      diffNotice: "previous notice",
    });
    for (const path of ["/a.ts", "/b.ts"]) {
      expect(
        reducer(
          current,
          actions.gitDiffLoaded({
            path,
            requestId: "old",
            original: "stale",
            modified: "stale",
            notice: "stale",
          }),
        ),
      ).toBe(current);
      expect(
        reducer(
          current,
          actions.gitDiffLoadFailed({ path, requestId: "old", message: "stale error" }),
        ),
      ).toBe(current);
    }
    const failed = reducer(
      current,
      actions.gitDiffLoadFailed({ path: "/a.ts", requestId: "latest", message: "Refresh failed" }),
    );
    expect(failed).toMatchObject({
      isLoadingDiff: false,
      diffOriginalContent: "head",
      diffModifiedContent: "working",
      diffNotice: "Refresh failed",
    });
  });

  it("invalidates pending requests on path selection and status fallback", () => {
    const current = makeState({
      selectedDiffPath: "/a.ts",
      diffRequestId: "latest",
      isLoadingDiff: true,
      diffOriginalContent: "head",
      diffModifiedContent: "working",
    });
    const selected = reducer(current, actions.gitDiffPathSelected("/b.ts"));
    expect(selected).toMatchObject({
      diffRequestId: null,
      isLoadingDiff: false,
      diffOriginalContent: null,
      diffModifiedContent: null,
    });
    const clean = reducer(current, actions.allReposGitStatusLoaded([]));
    expect(clean).toMatchObject({
      selectedDiffPath: null,
      diffRequestId: null,
      diffOriginalContent: null,
    });
    expect(reducer(current, actions.gitDiffPathSelected("/a.ts"))).toBe(current);
  });

  it("gitDiffNoticeSet updates the diff notice", () => {
    const state = reducer(undefined, actions.gitDiffNoticeSet("custom notice"));
    expect(state.diffNotice).toBe("custom notice");
  });
});

describe("gitSlice — pending native git sync", () => {
  it("gitSyncPathMarked stores each path once", () => {
    const once = reducer(undefined, actions.gitSyncPathMarked("/ws/README.md"));
    const twice = reducer(once, actions.gitSyncPathMarked("/ws/README.md"));
    expect(twice.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
  });

  it("gitSyncPathsMarked stores a batch in order", () => {
    const state = reducer(
      undefined,
      actions.gitSyncPathsMarked(["/ws/README.md", "/ws/checklist.md"]),
    );
    expect(state.pendingGitSyncPaths).toEqual(["/ws/README.md", "/ws/checklist.md"]);
  });

  it("gitSyncPathsMarked de-duplicates repeated and already-pending paths", () => {
    const state = reducer(
      makeState({ pendingGitSyncPaths: ["/ws/README.md"] }),
      actions.gitSyncPathsMarked([
        "/ws/README.md",
        "/ws/checklist.md",
        "/ws/checklist.md",
        "/ws/trace.md",
      ]),
    );
    expect(state.pendingGitSyncPaths).toEqual([
      "/ws/README.md",
      "/ws/checklist.md",
      "/ws/trace.md",
    ]);
  });

  it("gitSyncPathsMarked ignores empty batches", () => {
    const state = reducer(
      makeState({ pendingGitSyncPaths: ["/ws/README.md"] }),
      actions.gitSyncPathsMarked([]),
    );
    expect(state.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
  });

  it("gitSyncStarted records running state and attempt time", () => {
    const state = reducer(undefined, actions.gitSyncStarted({ attemptedAt: 123 }));
    expect(state.isGitSyncRunning).toBe(true);
    expect(state.lastGitSyncAttemptAt).toBe(123);
  });

  it("gitSyncSucceeded clears only flushed paths and the current diagnostic", () => {
    const state = reducer(
      makeState({
        pendingGitSyncPaths: ["/ws/README.md", "/ws/repohub-gui/src/App.tsx"],
        isGitSyncRunning: true,
        lastGitSyncAttemptAt: 124,
        currentGitSyncDiagnostic: {
          source: "pi-turn-done",
          severity: "error",
          message: "Pi git sync failed: push failed",
          retryable: false,
          updatedAt: 123,
        },
      }),
      actions.gitSyncSucceeded({ paths: ["/ws/README.md"] }),
    );
    expect(state.pendingGitSyncPaths).toEqual(["/ws/repohub-gui/src/App.tsx"]);
    expect(state.isGitSyncRunning).toBe(false);
    expect(state.currentGitSyncDiagnostic).toBeNull();
  });

  it("gitSyncFailed clears running state without clearing pending paths", () => {
    const state = reducer(
      makeState({ pendingGitSyncPaths: ["/ws/README.md"], isGitSyncRunning: true }),
      actions.gitSyncFailed(),
    );
    expect(state.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
    expect(state.isGitSyncRunning).toBe(false);
  });

  it("gitSyncDiagnosticSet and gitSyncDiagnosticCleared update toolbar diagnostic state", () => {
    const diagnostic = {
      source: "harness-cleanup" as const,
      severity: "warning" as const,
      message: "Harness git cleanup needs review",
      retryable: false,
      updatedAt: 456,
    };
    const withDiagnostic = reducer(undefined, actions.gitSyncDiagnosticSet(diagnostic));
    expect(withDiagnostic.currentGitSyncDiagnostic).toEqual(diagnostic);

    const cleared = reducer(withDiagnostic, actions.gitSyncDiagnosticCleared());
    expect(cleared.currentGitSyncDiagnostic).toBeNull();
  });
});

describe("gitSlice — comparison context safety", () => {
  const entry: GitComparisonEntry = {
    path: "same.txt",
    oldPath: null,
    status: "M",
    scope: "branch",
  };

  it("preserves the first-open invalidation fact baseline and advances only retained return epochs", () => {
    const store = createTestStore();
    store.dispatch(actions.comparisonOpened("ctx"));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(0);
    store.dispatch(actions.comparisonClosed("ctx"));
    store.dispatch(actions.comparisonInvalidated(null));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(0);
    store.dispatch(actions.comparisonOpened("ctx"));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(1);
    store.dispatch(actions.comparisonInvalidated(null));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(2);
  });
  it("bounds recent reviews, promotes return recency, invalidates association replacement and keeps inactive hints quiet", () => {
    const store = createTestStore();
    const open = (id: string, taskPath = id) =>
      store.dispatch(actions.comparisonOpened({ contextId: id, taskPath }));
    open("A");
    store.dispatch(
      actions.comparisonReviewChanged({
        contextId: "A",
        visibleCount: 200,
        collapsedRoots: ["/repo"],
        viewport: { listTop: 93, viewerTop: 140, viewerLeft: 60 },
      }),
    );
    store.dispatch(
      actions.comparisonFileSelected({ contextId: "A", selected: { root: "/repo", entry } }),
    );
    store.dispatch(actions.comparisonClosed("A"));
    for (const id of ["B", "C", "D"]) {
      open(id);
      store.dispatch(actions.comparisonClosed(id));
    }
    const inactive = store.getState().git.comparisonContexts.A;
    store.dispatch(actions.comparisonInvalidated(null));
    expect(store.getState().git.comparisonContexts.A).toBe(inactive);
    open("A");
    expect(store.getState().git.comparisonContexts.A.review.visibleCount).toBe(200);
    expect(store.getState().git.comparisonContexts.A.selected?.entry).toEqual(entry);
    store.dispatch(actions.comparisonClosed("A"));
    open("E");
    expect(Object.keys(store.getState().git.comparisonContexts)).toEqual(["C", "D", "A", "E"]);
    store.dispatch(actions.comparisonClosed("E"));
    open("A-new-association", "A");
    expect(store.getState().git.comparisonContexts.A).toBeUndefined();
    expect(store.getState().git.comparisonContexts["A-new-association"].selected).toBeNull();
    open("A");
    expect(store.getState().git.comparisonContexts.A.review.viewport.listTop).toBe(0);
    expect(store.getState().git.comparisonContexts.A.review.visibleCount).toBe(100);
  });

  it("invalidates all retained reviews on actual workspace replacement, not same-root summary refresh", () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/first" })));
    store.dispatch(actions.comparisonOpened("A"));
    store.dispatch(actions.comparisonClosed("A"));
    const generation = store.getState().git.workspaceGeneration;
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/first" })));
    expect(store.getState().git.comparisonContexts.A).toBeTruthy();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/second" })));
    expect(store.getState().git.comparisonContexts).toEqual({});
    expect(store.getState().git.workspaceGeneration).toBe(generation + 1);
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/first" })));
    store.dispatch(actions.comparisonOpened("A"));
    expect(store.getState().git.comparisonContexts.A.selected).toBeNull();
    expect(store.getState().git.comparisonContexts.A.observations).toEqual([]);
  });

  it("leaves idle and unchanged facts stable while explicit relevant invalidations retain freshness", () => {
    const store = createTestStore();
    store.dispatch(actions.allReposGitStatusLoaded([]));
    const idle = store.getState().git;
    store.dispatch(actions.allReposGitStatusRefreshed([]));
    expect(store.getState().git).toEqual(idle);
    store.dispatch(actions.comparisonOpened("ctx"));
    const context = store.getState().git.comparisonContexts.ctx;
    store.dispatch(actions.allReposGitStatusRefreshed([]));
    expect(store.getState().git.comparisonContexts.ctx).toBe(context);
    store.dispatch(actions.comparisonInvalidated(null));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(
      context.invalidationRevision + 1,
    );
    store.dispatch(actions.comparisonClosed("ctx"));
    const closed = store.getState().git;
    store.dispatch(actions.allReposGitStatusRefreshed([]));
    expect(store.getState().git).toEqual(closed);
  });

  it("reducer default never replaces an existing selection, including an unavailable one", () => {
    const store = createTestStore();
    store.dispatch(actions.comparisonOpened({ contextId: "c", taskPath: "/t" }));
    const gone = { root: "/repo", entry: { ...entry, path: "gone.txt" } };
    store.dispatch(actions.comparisonFileSelected({ contextId: "c", selected: gone }));
    const revision = store.getState().git.comparisonContexts.c.selectionRevision;
    store.dispatch(
      actions.comparisonDefaultSelected({ contextId: "c", selected: { root: "/repo", entry } }),
    );
    expect(store.getState().git.comparisonContexts.c.selected).toEqual(gone);
    expect(store.getState().git.comparisonContexts.c.selectionRevision).toBe(revision);
    store.dispatch(actions.comparisonDefaultSelected({ contextId: "missing", selected: gone }));
    expect(store.getState().git.comparisonContexts.missing).toBeUndefined();
  });
});
