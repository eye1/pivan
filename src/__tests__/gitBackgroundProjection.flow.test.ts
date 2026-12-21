import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createTestStore } from "./factories";
import { gitBackgroundFixture as snapshot } from "./factories/gitBackground";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  startGitBackgroundProjection,
  setGitBackgroundProjectionConnected,
} from "../features/git/state/backgroundProjection";
import { selectIsGitSyncRunning } from "../features/git/state/gitSelectors";
import { gitSlice } from "../features/git/state/gitSlice";
import type { WorkspaceGitBackgroundSnapshot } from "../shared/gitBackground";

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn(),
  subscribe: vi.fn(),
  cleanup: vi.fn(),
  pull: vi.fn(),
  flush: vi.fn(),
  list: vi.fn().mockResolvedValue([]),
  workspace: vi.fn(),
  process: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/git", () => ({
  getWorkspaceGitBackground: mocks.snapshot,
  subscribeWorkspaceGitBackground: mocks.subscribe,
  syncWorkspaceHarnessChanges: mocks.cleanup,
  syncWorkspaceOnPiStart: mocks.pull,
  syncWorkspaceOnPiTurnDone: mocks.flush,
  listAllGitChanges: mocks.list,
}));
vi.mock("../services/workspace", () => ({ scanCurrentWorkspace: mocks.workspace }));
vi.mock("../store/staleDevProcessCleanupScheduler", () => ({
  requestStaleDevProcessCleanup: mocks.process,
}));
function setup() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
  return store;
}
async function connect(store: ReturnType<typeof setup>) {
  let receive!: (value: WorkspaceGitBackgroundSnapshot) => void;
  const unlisten = vi.fn();
  mocks.subscribe.mockImplementation(async (callback) => {
    receive = callback;
    return unlisten;
  });
  mocks.snapshot.mockResolvedValue(snapshot());
  const stop = await startGitBackgroundProjection(store.dispatch, store.getState, store.subscribe);
  return { receive: (value: WorkspaceGitBackgroundSnapshot) => receive(value), stop, unlisten };
}
beforeEach(() => {
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
  vi.clearAllMocks();
  mocks.workspace.mockResolvedValue({ root: "/ws", epics: [], repos: [] });
});
afterEach(() => vi.unstubAllEnvs());

describe("native Git background fact projection (replaces frontend timer ownership)", () => {
  it("subscribes before reading, rejects older hydration, and never mutates on remount/disposal", async () => {
    const store = setup();
    let receive!: (value: WorkspaceGitBackgroundSnapshot) => void;
    const unlisten = vi.fn();
    mocks.subscribe.mockImplementation(async (callback) => {
      receive = callback;
      return unlisten;
    });
    let hydrate!: (value: WorkspaceGitBackgroundSnapshot) => void;
    mocks.snapshot.mockImplementation(
      () =>
        new Promise((resolve) => {
          hydrate = resolve;
        }),
    );
    const stop = await startGitBackgroundProjection(
      store.dispatch,
      store.getState,
      store.subscribe,
    );
    expect(mocks.subscribe.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.snapshot.mock.invocationCallOrder[0],
    );
    receive(snapshot({ sequence: 3, running: true }));
    hydrate(snapshot({ sequence: 2 }));
    await Promise.resolve();
    expect(selectIsGitSyncRunning(store.getState())).toBe(true);
    stop();
    stop();
    receive(snapshot({ sequence: 4 }));
    expect(store.getState().git.nativeBackground?.sequence).toBe(3);
    expect(unlisten).toHaveBeenCalledTimes(1);
    mocks.snapshot.mockResolvedValue(snapshot({ sequence: 5 }));
    const remount = await startGitBackgroundProjection(
      store.dispatch,
      store.getState,
      store.subscribe,
    );
    await Promise.resolve();
    expect(selectIsGitSyncRunning(store.getState())).toBe(false);
    remount();
    for (const effect of [mocks.cleanup, mocks.pull, mocks.flush])
      expect(effect).not.toHaveBeenCalled();
  });
  it("rejects old root/generation/sequence and keeps skipped pending paths and failures truthful", async () => {
    const store = setup();
    const s = await connect(store);
    store.dispatch(gitSlice.actions.gitSyncPathsMarked(["/ws/README.md"]));
    s.receive(snapshot({ generation: 3, sequence: 10 }));
    for (const stale of [
      snapshot({ workspaceRoot: "/other", sequence: 11 }),
      snapshot({ generation: 3, sequence: 9 }),
      snapshot({ generation: 2, sequence: 11 }),
    ])
      s.receive(stale);
    expect(store.getState().git.nativeBackground?.sequence).toBe(10);
    s.receive(
      snapshot({
        generation: 3,
        sequence: 11,
        outcome: {
          id: 11,
          reason: "startup",
          status: "skipped",
          messages: [],
          error: null,
          failureCount: 0,
          completedAt: 100,
        },
      }),
    );
    expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
    expect(mocks.workspace).not.toHaveBeenCalled();
    s.stop();
  });
  it("waits for the new native selection after A→B→A rather than projecting a late matching-root event", async () => {
    const store = setup();
    const s = await connect(store);
    let deliverOld!: (value: WorkspaceGitBackgroundSnapshot) => void;
    mocks.snapshot.mockReturnValueOnce(
      new Promise((resolve) => {
        deliverOld = resolve;
      }),
    );
    s.receive(snapshot({ sequence: 2 }));
    store.dispatch(workspaceLoaded({ root: "/other", epics: [], repos: [] }));
    store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
    s.receive(snapshot({ sequence: 3, running: true }));
    expect(store.getState().git.nativeBackground).toBeNull();
    mocks.snapshot.mockResolvedValue(snapshot({ generation: 3, sequence: 5 }));
    deliverOld(snapshot({ sequence: 4, running: true }));
    await vi.waitFor(() => {
      expect(store.getState().git.nativeBackground).toMatchObject({ generation: 3, sequence: 5 });
    });
    expect(selectIsGitSyncRunning(store.getState())).toBe(false);
    s.stop();
  });
  it("hydrates retained failure threshold, independent process opportunity and warning precedence once", async () => {
    const store = setup();
    const s = await connect(store);
    const failure = snapshot({
      sequence: 2,
      refreshOpportunity: 1,
      outcome: {
        id: 2,
        reason: "scheduled-refresh",
        status: "error",
        messages: [],
        error: "cannot pull with rebase: You have unstaged changes",
        failureCount: 3,
        completedAt: 10,
      },
    });
    s.receive(failure);
    expect(store.getState().git.currentGitSyncDiagnostic?.severity).toBe("error");
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain("still blocked");
    s.receive({ ...failure, sequence: 3 });
    expect(mocks.process).toHaveBeenCalledExactlyOnceWith(expect.any(Function), "/ws", {
      reason: "scheduled-refresh",
    });
    s.receive(
      snapshot({
        sequence: 4,
        outcome: {
          id: 4,
          reason: "startup",
          status: "success",
          messages: ["⚠️ cleanup warning", "⚠️ pull warning"],
          error: null,
          failureCount: 0,
          completedAt: 20,
        },
      }),
    );
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toBe("⚠️ cleanup warning");
    s.stop();
  });
  it("disconnects only subscriptions, rejects late callbacks and reconnects through a snapshot", async () => {
    const store = setup();
    const s = await connect(store);
    s.receive(snapshot({ sequence: 2 }));
    const oldCallback = mocks.subscribe.mock.calls[0][0];
    await Promise.resolve();
    await Promise.resolve();
    await setGitBackgroundProjectionConnected(false);
    const snapshotReads = mocks.snapshot.mock.calls.length;
    oldCallback(snapshot({ sequence: 3, running: true }));
    await Promise.resolve();
    expect(mocks.snapshot).toHaveBeenCalledTimes(snapshotReads);
    expect(store.getState().git.nativeBackground?.sequence).toBe(2);
    mocks.snapshot.mockResolvedValue(snapshot({ sequence: 4, running: true }));
    await setGitBackgroundProjectionConnected(true);
    await Promise.resolve();
    expect(store.getState().git.nativeBackground?.sequence).toBe(4);
    expect(selectIsGitSyncRunning(store.getState())).toBe(true);
    expect(mocks.subscribe).toHaveBeenCalledTimes(2);
    for (const effect of [mocks.cleanup, mocks.pull, mocks.flush])
      expect(effect).not.toHaveBeenCalled();
    s.stop();
  });
  it("does not turn retained older success into recovery or finish an explicit in-flight request", async () => {
    const store = setup();
    const s = await connect(store);
    store.dispatch(
      gitSlice.actions.gitSyncDiagnosticSet({
        source: "pi-start",
        severity: "error",
        message: "newer failure",
        retryable: false,
        updatedAt: 200,
      }),
    );
    store.dispatch(gitSlice.actions.gitSyncStarted({ attemptedAt: 200 }));
    s.receive(
      snapshot({
        sequence: 2,
        outcome: {
          id: 2,
          reason: "startup",
          status: "success",
          messages: [],
          error: null,
          failureCount: 0,
          completedAt: 100,
        },
      }),
    );
    expect(store.getState().git.currentGitSyncDiagnostic?.updatedAt).toBe(200);
    expect(store.getState().git.isGitSyncRunning).toBe(true);
    s.stop();
  });
  it.each([
    "Could not resolve host: github.com",
    "Connection timed out",
    "Connection refused",
    "Permission denied (publickey)",
  ])("retains background %s in Git diagnostics without a recovery caller", async (error) => {
    const store = setup();
    const s = await connect(store);
    s.receive(
      snapshot({
        sequence: 2,
        outcome: {
          id: 2,
          reason: "scheduled-refresh",
          status: "error",
          messages: [],
          error,
          failureCount: 1,
          completedAt: 100,
        },
      }),
    );
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "error",
      message: expect.stringContaining(error),
      updatedAt: 100,
    });
    s.receive(
      snapshot({
        sequence: 3,
        outcome: {
          id: 3,
          reason: "scheduled-refresh",
          status: "success",
          messages: [],
          error: null,
          failureCount: 0,
          completedAt: 101,
        },
      }),
    );
    expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
    for (const effect of [mocks.cleanup, mocks.pull, mocks.flush])
      expect(effect).not.toHaveBeenCalled();
    s.stop();
  });
  it("projects retained actual blocker before an unrelated cleanup trigger without clearing pending work", async () => {
    const store = setup();
    const s = await connect(store);
    const trigger = "/ws/epics/E0005-pivan/T1401-other/kanban.json\nforged";
    const error =
      'Primary checkout has 2 unpushed commit(s); "abc123" Retain research: content/input.md (owner E0009/T0006); authored.md (owner unknown/non-task). Review feature-worktree/PR.';
    store.dispatch(gitSlice.actions.gitSyncPathsMarked([trigger]));
    s.receive(
      snapshot({
        sequence: 2,
        outcome: {
          id: 2,
          reason: trigger,
          status: "error",
          messages: [],
          error,
          failureCount: 1,
          completedAt: 100,
        },
      }),
    );
    const message = store.getState().git.currentGitSyncDiagnostic?.message ?? "";
    expect(message).toBe(
      `Workspace operational sync blocked: ${JSON.stringify(error)}. Cleanup trigger (not necessarily the cause): ${JSON.stringify(trigger)}.`,
    );
    expect(message.indexOf("E0009/T0006")).toBeLessThan(message.indexOf("T1401-other"));
    expect(message).not.toContain("\n");
    expect(store.getState().git.pendingGitSyncPaths).toEqual([trigger]);
    expect(mocks.cleanup).not.toHaveBeenCalled();
    s.stop();
  });
  it("re-observes on unchanged status completion with sync dev-disabled and rejects pre-disconnect observations", async () => {
    const store = setup();
    let sequence = 0;
    mocks.subscribe.mockResolvedValue(vi.fn());
    mocks.snapshot.mockImplementation(async () =>
      snapshot({
        sequence: ++sequence,
        enabled: false,
        lockObservation: {
          observationId: String(sequence),
          startedAt: sequence,
          observedAt: sequence,
          checkout: "/ws",
          indexPath: "/ws/.git/index",
          lockPath: "/ws/.git/index.lock",
          presence: "absent",
          physical: null,
          confidence: "unknown",
          holderReason: "holder-inspection-unavailable",
          reason: null,
          operations: [],
          lookupReason: null,
        },
      }),
    );
    const stop = await startGitBackgroundProjection(
      store.dispatch,
      store.getState,
      store.subscribe,
    );
    await Promise.resolve();
    const first = sequence;
    store.dispatch(gitSlice.actions.gitInventoryLoadStarted());
    store.dispatch(gitSlice.actions.allReposGitStatusRefreshed([]));
    await Promise.resolve();
    await Promise.resolve();
    expect(sequence).toBeGreaterThan(first);
    const prior = sequence;
    store.dispatch(gitSlice.actions.gitInventoryLoadStarted());
    store.dispatch(gitSlice.actions.allReposGitStatusRefreshed([]));
    await Promise.resolve();
    await Promise.resolve();
    expect(sequence).toBeGreaterThan(prior);
    expect(store.getState().git.nativeBackground?.lockObservation?.presence).toBe("absent");
    expect(store.getState().git.lastGitSyncAttemptAt).toBeNull();
    for (const effect of [mocks.cleanup, mocks.pull, mocks.flush, mocks.process])
      expect(effect).not.toHaveBeenCalled();
    stop();
  });
  it("has no frontend automatic Git scheduling fallback", () => {
    const source = readFileSync(`${process.cwd()}/src/app/events/fileWatcher.ts`, "utf8");
    expect(source).not.toContain("requestHarnessGitCleanup");
    const projection = readFileSync(
      `${process.cwd()}/src/features/git/state/backgroundProjection.ts`,
      "utf8",
    );
    expect(projection).not.toMatch(
      /setInterval|syncWorkspaceHarnessChanges|syncWorkspaceOnPiStart/,
    );
  });
});
