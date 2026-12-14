import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestStore, makeWorkspaceSummary } from "./factories";
import type { GitClock } from "../features/git/application/statusRuntime";
import { observeComparisonAcquisition } from "../features/git/state/comparisonAcquisition";
import {
  allReposGitStatusRefreshed,
  comparisonClosed,
  comparisonFileSelected,
  comparisonInvalidated,
  comparisonMetadataChanged,
  comparisonOpened,
  comparisonRefreshRequested,
  comparisonVisibilityChanged,
} from "../features/git/state/gitSlice";
import { readTaskComparisonContent } from "../features/git/state/gitThunks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  observeGitComparison,
  observeLocalGitComparison,
  readGitComparisonFile,
} from "../services/git";
import type { GitComparison, GitComparisonEntry } from "../shared/git";

vi.mock("../services/git", async (original) => ({
  ...(await original<typeof import("../services/git")>()),
  observeGitComparison: vi.fn(),
  observeLocalGitComparison: vi.fn(),
  readGitComparisonFile: vi.fn(),
}));

const entry: GitComparisonEntry = {
  path: "work.txt",
  oldPath: null,
  status: "M",
  scope: "unstaged",
};
const roots = [{ root: "/one", base: "main" }];
const observation = (root: string): GitComparison => ({
  root,
  branch: "feature",
  head: "a".repeat(40),
  target: null,
  metadataPaths: [`${root}/.git/index`],
  branchError: null,
  branchEntries: [],
  localEntries: [entry],
  branchLimited: false,
  localLimited: false,
  observedAt: Date.now(),
});
const local = vi.mocked(observeLocalGitComparison);
const target = vi.mocked(observeGitComparison);
const file = vi.mocked(readGitComparisonFile);
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function setup() {
  const schedule = vi.fn<GitClock["schedule"]>((callback, delay) => {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  });
  const clock: GitClock = { now: Date.now, elapsed: Date.now, schedule };
  const store = createTestStore();
  const dispatch = store.dispatch;
  dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/workspace" })));
  return {
    dispatch,
    schedule,
    open(contextId = "one", association = roots) {
      dispatch(comparisonOpened({ contextId, taskPath: "/task" }));
      return observeComparisonAcquisition(store, contextId, association, clock);
    },
    context: () => store.getState().git.comparisonContexts.one,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  local.mockReset().mockImplementation(async (root) => observation(root));
  target.mockReset().mockImplementation(async (root) => observation(root));
  file.mockReset();
});
afterEach(() => vi.useRealTimers());

it.each([
  { name: "quiet window after the last hint", hints: 2, readsAt: [70] },
  { name: "250 ms cap during continuous hints", hints: 16, readsAt: [250, 350] },
])("reads at the $name without polling", async ({ hints, readsAt }) => {
  const s = setup();
  s.open();
  await tick(50);
  const start = Date.now();
  const reads: number[] = [];
  local.mockImplementation(async (root) => {
    reads.push(Date.now() - start);
    return observation(root);
  });
  for (let i = 0; i < hints; i++) {
    s.dispatch(comparisonMetadataChanged("/one/.git/index"));
    await tick(20);
  }
  await tick(200);
  expect(reads).toEqual(readsAt);
  await tick(30_000);
  expect(reads).toEqual(readsAt);
});

it("stays idle for unrelated metadata and inventory; bound hints read only the affected root, Refresh Git reads all", async () => {
  const s = setup();
  s.open("one", [...roots, { root: "/two", base: "release" }]);
  await tick(50);
  const before = s.context();
  s.dispatch(comparisonMetadataChanged("/workspace/.git/index"));
  s.dispatch(comparisonMetadataChanged("/one/.git/refs/heads/another"));
  s.dispatch(allReposGitStatusRefreshed([]));
  await tick(30_000);
  expect(s.context()).toBe(before);
  expect(target).toHaveBeenCalledTimes(2);
  s.dispatch(comparisonMetadataChanged("/two/.git/index"));
  await tick(50);
  expect(target.mock.calls.slice(2)).toEqual([["/two", "release", false, "branch"]]);
  s.dispatch(comparisonMetadataChanged("/two/.git/index"));
  s.dispatch(comparisonRefreshRequested("one"));
  await tick(50);
  expect(target.mock.calls.slice(3)).toEqual([
    ["/one", "main", true, "branch"],
    ["/two", "release", true, "branch"],
  ]);
  await tick(30_000);
  expect(target).toHaveBeenCalledTimes(5);
});

it.each(["local", "target", "selected content"] as const)(
  "waits for %s IO, then reads the newest hints exactly once",
  async (kind) => {
    const s = setup();
    s.open();
    const pending = deferred<GitComparison>();
    const content = deferred<{ original: string; modified: string; notice: null }>();
    if (kind === "local") local.mockReturnValueOnce(pending.promise);
    if (kind === "target") target.mockReturnValueOnce(pending.promise);
    await tick(50);
    if (kind === "selected content") {
      file.mockReturnValueOnce(content.promise);
      s.dispatch(comparisonFileSelected({ contextId: "one", selected: { root: "/one", entry } }));
      void s.dispatch(readTaskComparisonContent("one"));
      expect(file).toHaveBeenCalledTimes(1);
    }
    for (let i = 0; i < 15; i++) {
      s.dispatch(comparisonInvalidated(kind === "local" ? null : `/one/hint-${i}.txt`));
      await tick(20);
    }
    expect(local).toHaveBeenCalledTimes(1);
    expect(target).toHaveBeenCalledTimes(1);
    expect(s.context().invalidationRevision).toBe(15);
    if (kind === "selected content") {
      content.resolve({ original: "before", modified: "accepted slow bytes", notice: null });
    } else {
      pending.resolve(observation("/one"));
    }
    await tick(0);
    if (kind === "selected content") {
      expect(s.context().content?.modified).toBe("accepted slow bytes");
    }
    await tick(49);
    expect(local).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(local).toHaveBeenCalledTimes(2);
    expect(target).toHaveBeenLastCalledWith("/one", "main", false, "branch");
    expect(s.context().dirtyRoots).toEqual({});
    await tick(1_000);
    expect(local).toHaveBeenCalledTimes(2);
  },
);

it.each(["inactive", "closed", "association replaced", "workspace replaced"] as const)(
  "cancels the queued read when the context is %s and schedules fresh on return",
  async (mode) => {
    const s = setup();
    s.open();
    await tick(20);
    const stale = s.schedule.mock.calls[0][0];
    if (mode === "inactive") {
      s.dispatch(comparisonVisibilityChanged({ contextId: "one", active: false }));
    } else if (mode === "closed") {
      s.dispatch(comparisonClosed("one"));
    } else if (mode === "association replaced") {
      s.open("replacement", [{ root: "/replacement", base: "release" }]);
    } else {
      s.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/new-workspace" })));
    }
    s.dispatch(comparisonMetadataChanged("/one/.git/index"));
    await tick(30);
    stale();
    expect(target).not.toHaveBeenCalled();
    if (mode === "inactive") {
      s.dispatch(comparisonVisibilityChanged({ contextId: "one", active: true }));
    } else if (mode !== "association replaced") {
      s.open(mode === "closed" ? "one" : "new-generation");
    }
    await tick(50);
    expect(target).toHaveBeenCalledExactlyOnceWith(
      mode === "association replaced" ? "/replacement" : "/one",
      mode === "association replaced" ? "release" : "main",
      true,
      "branch",
    );
  },
);

it("shares a pending epoch across duplicate opens and never reads that epoch again", async () => {
  const s = setup();
  const stopFirst = s.open();
  await tick(20);
  const stopSecond = s.open();
  expect(vi.getTimerCount()).toBe(1);
  await tick(50);
  expect(local).toHaveBeenCalledTimes(1);
  expect(s.context().invalidationRevision).toBe(1);
  s.dispatch(comparisonFileSelected({ contextId: "one", selected: { root: "/one", entry } }));
  await tick(1_000);
  expect(local).toHaveBeenCalledTimes(1);
  stopSecond();
  s.dispatch(comparisonRefreshRequested("one"));
  expect(vi.getTimerCount()).toBe(1);
  stopFirst();
  expect(vi.getTimerCount()).toBe(0);
});

it("gives a same-id reopen its own timer, even if a stale callback survives cancellation", async () => {
  const s = setup();
  const stop = s.open();
  await tick(20);
  const stale = s.schedule.mock.calls[0][0];
  s.dispatch(comparisonClosed("one"));
  stop();
  s.open();
  stale();
  await tick(49);
  expect(local).not.toHaveBeenCalled();
  await tick(1);
  expect(local).toHaveBeenCalledTimes(1);
});
