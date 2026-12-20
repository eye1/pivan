import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { receiveGitBackgroundFixture } from "./factories/gitBackground";
import {
  flushPendingGitSync,
  runHarnessGitCleanup,
  loadAllGitStatus,
  loadDiff,
  commitAndPushRepo,
} from "../features/git/commands";
import { gitSyncPathsMarked, gitSyncDiagnosticSet } from "../features/git/state/gitSlice";
import { createSessionEffects } from "../features/session-events/events/effectsAdapter";
import { AUTO_SYNC_SKIPPED } from "../shared/gitBackground";
import * as git from "../services/git";

vi.mock("../services/git", () => ({
  syncWorkspaceOnPiStart: vi.fn(),
  syncWorkspaceOnPiTurnDone: vi.fn(),
  syncWorkspaceHarnessChanges: vi.fn(),
  listAllGitChanges: vi.fn(),
  readGitHeadFile: vi.fn(),
  readGitWorkingTreeFile: vi.fn(),
  commitAndPushAll: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: vi.fn(async () => ({ root: "/a", epics: [], repos: [] })),
}));
const mocks = vi.mocked(git);
function setup(root = "/a") {
  const store = createTestStore();
  store.dispatch(workspaceLoaded({ root, epics: [], repos: [] }));
  return store;
}
function outage(store: ReturnType<typeof setup>) {
  store.dispatch(
    gitSyncDiagnosticSet({
      source: "pi-start",
      severity: "error",
      message: "Could not resolve host: github.com",
      retryable: false,
      updatedAt: Date.now(),
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
  vi.clearAllMocks();
  mocks.syncWorkspaceOnPiStart.mockResolvedValue("up to date");
  mocks.syncWorkspaceOnPiTurnDone.mockResolvedValue("synced");
  mocks.syncWorkspaceHarnessChanges.mockResolvedValue("cleaned");
  mocks.listAllGitChanges.mockResolvedValue([]);
  mocks.readGitHeadFile.mockResolvedValue("before");
  mocks.readGitWorkingTreeFile.mockResolvedValue("after");
  mocks.commitAndPushAll.mockResolvedValue("manual committed");
});
afterEach(() => vi.unstubAllEnvs());

describe("selected workspace automatic sync", () => {
  it("denies unselected and unconfirmed targets while preserving inspection, manual actions and outage facts", async () => {
    const store = createTestStore();
    outage(store);
    const effects = createSessionEffects(store.dispatch, "/a");
    expect(effects.gitEnabled()).toBe(false);
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "startup" }));
    store.dispatch(workspaceLoaded({ root: "/a", epics: [], repos: [] }));
    outage(store);
    store.dispatch(gitSyncPathsMarked(["/a/README.md"]));
    await store.dispatch(flushPendingGitSync({ sessionId: "s" }));
    expect(await effects.startGitSync()).toBe(AUTO_SYNC_SKIPPED);
    effects.gitSucceeded(AUTO_SYNC_SKIPPED);
    expect(mocks.syncWorkspaceOnPiStart).not.toHaveBeenCalled();
    expect(mocks.syncWorkspaceOnPiTurnDone).not.toHaveBeenCalled();
    expect(mocks.syncWorkspaceHarnessChanges).not.toHaveBeenCalled();
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain(
      "Could not resolve host",
    );
    await store.dispatch(loadAllGitStatus());
    await store.dispatch(loadDiff({ path: "/a/README.md" }));
    await store.dispatch(commitAndPushRepo("/a"));
    expect(mocks.listAllGitChanges).toHaveBeenCalled();
    expect(mocks.readGitHeadFile).toHaveBeenCalledWith("/a/README.md");
    expect(mocks.commitAndPushAll).toHaveBeenCalled();
  });

  it("allows fresh selections and uses the same native target for cleanup and its follow-up pull", async () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const store = setup();
    receiveGitBackgroundFixture(store.dispatch, { workspaceRoot: "/a", generation: 4 });
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "startup" }));
    expect(mocks.syncWorkspaceHarnessChanges).toHaveBeenCalledExactlyOnceWith({
      workspaceRoot: "/a",
      generation: 4,
    });
    expect(mocks.syncWorkspaceOnPiStart).toHaveBeenCalledExactlyOnceWith({
      workspaceRoot: "/a",
      generation: 4,
    });
  });

  it("lets admitted cleanup finish but denies follow-up pull and completion after A→B→A", async () => {
    const store = setup();
    receiveGitBackgroundFixture(store.dispatch, { workspaceRoot: "/a" });
    let finish!: (value: string) => void;
    mocks.syncWorkspaceHarnessChanges.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const running = store.dispatch(runHarnessGitCleanup({ reasonPath: "old cleanup" }));
    expect(store.getState().git.isGitSyncRunning).toBe(true);
    store.dispatch(workspaceLoaded({ root: "/b", epics: [], repos: [] }));
    store.dispatch(workspaceLoaded({ root: "/a", epics: [], repos: [] }));
    receiveGitBackgroundFixture(store.dispatch, {
      workspaceRoot: "/a",
      generation: 3,
      sequence: 3,
    });
    outage(store);
    finish("cleaned");
    await running;
    expect(mocks.syncWorkspaceOnPiStart).not.toHaveBeenCalled();
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain(
      "Could not resolve host",
    );
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "current cleanup" }));
    expect(mocks.syncWorkspaceOnPiStart).toHaveBeenCalledExactlyOnceWith({
      workspaceRoot: "/a",
      generation: 3,
    });
  });

  it("native skips and late Pi completions retain the original Git diagnostic", async () => {
    const store = setup();
    receiveGitBackgroundFixture(store.dispatch, { workspaceRoot: "/a" });
    outage(store);
    const original = store.getState().git.currentGitSyncDiagnostic;
    const effects = createSessionEffects(store.dispatch, "/a");
    mocks.syncWorkspaceOnPiStart.mockResolvedValueOnce(AUTO_SYNC_SKIPPED);
    effects.gitSucceeded(await effects.startGitSync());
    expect(store.getState().git.currentGitSyncDiagnostic).toBe(original);
    const result = await effects.startGitSync();
    store.dispatch(workspaceLoaded({ root: "/b", epics: [], repos: [] }));
    receiveGitBackgroundFixture(store.dispatch, {
      workspaceRoot: "/b",
      generation: 2,
      sequence: 2,
    });
    outage(store);
    const current = store.getState().git.currentGitSyncDiagnostic;
    effects.gitSucceeded(result);
    effects.gitFailed(new Error("late failure"));
    expect(store.getState().git.currentGitSyncDiagnostic).toBe(current);
  });

  it.each([
    "Could not resolve host: github.com",
    "Connection timed out",
    "Connection refused",
    "Permission denied (publickey)",
    "Authentication failed",
    "merge conflict",
    "git not found",
  ])("retains Pi-start owner diagnostics for %s without recovery effects", async (message) => {
    const store = setup();
    receiveGitBackgroundFixture(store.dispatch, { workspaceRoot: "/a" });
    const effects = createSessionEffects(store.dispatch, "/a");
    await effects.startGitSync();
    effects.gitFailed(new Error(message));
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "pi-start",
      severity: "error",
      message: `Pi git sync failed: ${message}`,
      retryable: false,
    });
    expect(mocks.syncWorkspaceOnPiStart).toHaveBeenCalledTimes(1);
    await effects.startGitSync();
    effects.gitSucceeded("up to date");
    expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
  });

  it("does not let a prior Pi request erase or replace newer Git diagnostics", async () => {
    const store = setup();
    receiveGitBackgroundFixture(store.dispatch, { workspaceRoot: "/a" });
    const effects = createSessionEffects(store.dispatch, "/a");
    await effects.startGitSync();
    outage(store);
    const newer = store.getState().git.currentGitSyncDiagnostic;
    effects.gitSucceeded("up to date");
    effects.gitFailed(new Error("older failure"));
    expect(store.getState().git.currentGitSyncDiagnostic).toBe(newer);
  });
});
