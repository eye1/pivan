import { describe, expect, it } from "vitest";
import { gitSlice } from "../features/git/state/gitSlice";
import { createComparisonContextSelector } from "../features/git/state/gitSelectors";
import type { GitComparison, GitComparisonContent, GitComparisonEntry } from "../shared/git";
import { comparisonSelectionKey } from "../shared/git";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories";

const { reducer, actions } = gitSlice;
const observation: GitComparison = {
  root: "/repo",
  branch: "feature",
  head: "a".repeat(40),
  target: null,
  metadataPaths: [],
  branchError: "Provider unavailable",
  branchEntries: [],
  localEntries: [],
  branchLimited: false,
  localLimited: false,
  observedAt: 1,
};
const entry = (path: string): GitComparisonEntry => ({
  path,
  oldPath: null,
  status: "M",
  scope: "unstaged",
});
function fixture() {
  const selectContext = createComparisonContextSelector();
  let state = reducer(undefined, actions.comparisonOpened({ contextId: "one", taskPath: "/task" }));
  function select(path: string, contextId = "one") {
    state = reducer(
      state,
      actions.comparisonFileSelected({
        contextId,
        selected: { root: "/repo", entry: entry(path) },
      }),
    );
  }
  function accept(path: string, text: string | GitComparisonContent = path, contextId = "one") {
    select(path, contextId);
    state = reducer(state, actions.comparisonContentStarted({ contextId, requestId: "read" }));
    const context = state.comparisonContexts[contextId];
    state = reducer(
      state,
      actions.comparisonContentFinished({
        contextId,
        requestId: "read",
        selectionRevision: context.selectionRevision,
        selectionKey: comparisonSelectionKey(context.selected!),
        observationKey: context.revision,
        observation,
        content:
          typeof text === "string" ? { original: "index", modified: text, notice: null } : text,
      }),
    );
  }
  return {
    get state() {
      return state;
    },
    get view() {
      return selectContext({ git: state }, "one");
    },
    select,
    accept,
    apply(action: Parameters<typeof reducer>[1]) {
      state = reducer(state, action);
    },
  };
}

describe("bounded last-accepted selected comparison results", () => {
  it("includes image bytes in the existing result budget without dropping active content", () => {
    const f = fixture();
    const content = (size: number): GitComparisonContent => ({
      original: null,
      modified: null,
      notice: null,
      preview: { kind: "image", source: "feature-head", mime: "image/png", data: "a".repeat(size) },
    });
    for (let i = 0; i < 8; i++) f.accept(`image${i}.png`, content(100_000));
    expect(f.state.comparisonResults.length).toBeLessThan(8);
    expect(
      f.state.comparisonResults.reduce((sum, r) => sum + r.estimatedBytes, 0),
    ).toBeLessThanOrEqual(2 * 1024 * 1024);
    const before = f.state.comparisonResults;
    f.accept("large.png", content(300_000));
    expect(f.view.content?.preview?.kind).toBe("image");
    expect(f.state.comparisonResults).toEqual(before);
    f.select("other");
    f.select("large.png");
    expect(f.view.content).toBeNull();
  });
  it("projects retained display through a stable selector without overriding authoritative disappearance", () => {
    const f = fixture();
    f.accept("a");
    f.accept("b");
    f.select("a");
    const view = f.view;
    expect(view.content?.modified).toBe("a");
    expect(f.view).toBe(view);
    f.apply(actions.gitSyncStarted({ attemptedAt: 2 }));
    expect(f.view).toBe(view);
    f.apply(actions.comparisonReadStarted({ contextId: "one", requestId: "gone" }));
    f.apply(
      actions.comparisonReadFinished({
        contextId: "one",
        requestId: "gone",
        observations: [observation],
      }),
    );
    expect(f.view.contentKey).toBe("unavailable");
    expect(f.view.content).toBeNull();
  });
  it("rejects a concurrently moved branch identity and queues fresh metadata without confirming old target facts", () => {
    const f = fixture();
    f.apply(actions.comparisonReadStarted({ contextId: "one", requestId: "split" }));
    f.apply(
      actions.comparisonReadFinished({
        contextId: "one",
        requestId: "split",
        localOnly: true,
        readRoots: ["/repo"],
        observations: [observation],
      }),
    );
    f.apply(
      actions.comparisonReadFinished({
        contextId: "one",
        requestId: "split",
        targetOnly: true,
        readRoots: ["/repo"],
        observations: [{ ...observation, head: "d".repeat(40) }],
      }),
    );
    const context = f.state.comparisonContexts.one;
    expect(context.observations[0].head).toBe(observation.head);
    expect(context.observations[0].target).toBeNull();
    expect(context.observations[0].branchError).toContain("Feature changed");
    expect(context.dirtyRoots).toEqual({ "/repo": null });
    expect(context.targetRequestId).toBeNull();
  });
  it("keeps actual A bytes/provenance on ABA but never marks retained bytes current", () => {
    const f = fixture();
    f.accept("a", "old A");
    f.accept("b", "B");
    f.select("a");
    expect(f.view.content?.modified).toBe("old A");
    expect(f.view.contentObservation).toEqual(observation);
    expect(f.state.comparisonContexts.one.contentObservation).toBeNull();
    expect(f.state.comparisonContexts.one.contentKey).toBeNull();
    expect(f.state.comparisonResults.map((r) => r.key)).toEqual([
      comparisonSelectionKey({ root: "/repo", entry: entry("b") }),
      comparisonSelectionKey({ root: "/repo", entry: entry("a") }),
    ]);
    f.accept("a", "new A");
    f.select("b");
    f.select("a");
    expect(f.view.content?.modified).toBe("new A");
  });
  it("caps entries globally and promotes a selected hit instead of retaining a viewer farm", () => {
    const f = fixture();
    for (let i = 0; i < 8; i++) f.accept(`file${i}`);
    f.select("file0");
    f.accept("file8");
    expect(f.state.comparisonResults).toHaveLength(8);
    f.select("file1");
    expect(f.state.comparisonContexts.one.content).toBeNull();
    f.select("file0");
    expect(f.view.content?.modified).toBe("file0");
  });
  it("counts strings/metadata/active overlap, evicts to the byte bound and bypasses oversized results", () => {
    const f = fixture();
    for (let i = 0; i < 8; i++) f.accept(`file${i}`, "x".repeat(100_000));
    expect(f.state.comparisonResults.length).toBeLessThan(8);
    expect(
      f.state.comparisonResults.reduce((sum, r) => sum + r.estimatedBytes, 0),
    ).toBeLessThanOrEqual(2 * 1024 * 1024);
    const before = f.state.comparisonResults;
    f.accept("oversized", "z".repeat(300_000));
    expect(f.state.comparisonContexts.one.content?.modified).toHaveLength(300_000);
    expect(f.state.comparisonResults).toEqual(before);
    f.select("other");
    f.select("oversized");
    expect(f.state.comparisonContexts.one.content).toBeNull();
  });
  it("clears incompatible association/workspace results rather than treating paths as byte versions", () => {
    const f = fixture();
    f.accept("a");
    f.apply(actions.comparisonClosed("one"));
    f.apply(actions.comparisonOpened({ contextId: "replacement", taskPath: "/task" }));
    expect(f.state.comparisonResults).toEqual([]);
    f.accept("a", "replacement", "replacement");
    f.apply(workspaceLoaded(makeWorkspaceSummary({ root: "/replacement-workspace" })));
    expect(f.state.comparisonResults).toEqual([]);
    expect(f.state.comparisonContexts).toEqual({});
  });
});
