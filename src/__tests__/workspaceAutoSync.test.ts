import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { applyWorkspaceAutoSync } from "../store/thunks/workspaceAutoSyncThunks";
import { selectWorkspaceAutoSyncRequest } from "../store/selectors/uiPrefsSelectors";
const selectWorkspaceAutoSyncEnabled = (
  state: ReturnType<ReturnType<typeof createTestStore>["getState"]>,
) => selectWorkspaceAutoSyncRequest(state) !== null;
import {
  flushPendingGitSync,
  runHarnessGitCleanup,
  loadAllGitStatus,
  loadDiff,
  commitAndPushRepo,
} from "../features/git/commands";
import { gitSyncPathsMarked, gitSyncDiagnosticSet } from "../features/git/state/gitSlice";
import { createSessionEffects } from "../features/session-events/events/effectsAdapter";
import {
  AUTO_SYNC_SKIPPED,
  autoSyncEnvironmentAllowed,
  type WorkspaceAutoSyncPreference,
} from "../shared/workspaceAutoSync";
import * as git from "../services/git";

vi.mock("../services/git", () => ({
  getWorkspaceAutoSync: vi.fn(),
  setWorkspaceAutoSync: vi.fn(),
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
const saved = new Map<string, boolean>();
let revision = 0;
const preference = (root: string): WorkspaceAutoSyncPreference => ({
  workspaceRoot: root,
  enabled: saved.get(root) ?? false,
  revision,
});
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
  saved.clear();
  revision = 0;
  mocks.getWorkspaceAutoSync.mockImplementation(async (root) => preference(root));
  mocks.setWorkspaceAutoSync.mockImplementation(async (root, enabled) => {
    saved.set(root, enabled);
    revision++;
    return preference(root);
  });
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
  it("denies unresolved/off requests while preserving inspection, manual actions and outage facts", async () => {
    const store = setup();
    outage(store);
    const effects = createSessionEffects(store.dispatch, "/a");
    expect(effects.gitEnabled()).toBe(false);
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "startup" }));
    await store.dispatch(applyWorkspaceAutoSync());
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

  it("persists per-root choices across reload and never treats env opt-in as overriding Off", async () => {
    const store = setup();
    await store.dispatch(applyWorkspaceAutoSync(true));
    expect(selectWorkspaceAutoSyncEnabled(store.getState())).toBe(true);
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    expect(selectWorkspaceAutoSyncEnabled(store.getState())).toBe(false);
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    store.dispatch(workspaceLoaded({ root: "/b", epics: [], repos: [] }));
    expect(selectWorkspaceAutoSyncEnabled(store.getState())).toBe(false);
    await store.dispatch(applyWorkspaceAutoSync());
    expect(store.getState().uiPrefs.workspaceAutoSync.value?.enabled).toBe(false);
    const restarted = setup("/a");
    await restarted.dispatch(applyWorkspaceAutoSync());
    expect(selectWorkspaceAutoSyncEnabled(restarted.getState())).toBe(true);
    await restarted.dispatch(applyWorkspaceAutoSync(false));
    expect(selectWorkspaceAutoSyncEnabled(restarted.getState())).toBe(false);
  });

  it("rejects late preference resolution after workspace switching", async () => {
    const store = setup();
    let finish!: (value: WorkspaceAutoSyncPreference) => void;
    mocks.getWorkspaceAutoSync.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const old = store.dispatch(applyWorkspaceAutoSync());
    store.dispatch(workspaceLoaded({ root: "/b", epics: [], repos: [] }));
    await store.dispatch(applyWorkspaceAutoSync());
    finish({ workspaceRoot: "/a", enabled: true, revision: 1 });
    await old;
    expect(store.getState().uiPrefs.workspaceAutoSync.value).toMatchObject({
      workspaceRoot: "/b",
      enabled: false,
    });
    expect(selectWorkspaceAutoSyncEnabled(store.getState())).toBe(false);
  });

  it("does not acknowledge a failed save or read, and can explicitly reload", async () => {
    const store = setup();
    await store.dispatch(applyWorkspaceAutoSync());
    mocks.setWorkspaceAutoSync.mockRejectedValueOnce(new Error("disk full"));
    await store.dispatch(applyWorkspaceAutoSync(true));
    expect(store.getState().uiPrefs.workspaceAutoSync).toMatchObject({
      value: { enabled: false },
      error: "Error: disk full",
      applying: false,
    });
    expect(selectWorkspaceAutoSyncEnabled(store.getState())).toBe(false);
    await store.dispatch(applyWorkspaceAutoSync());
    expect(store.getState().uiPrefs.workspaceAutoSync.error).toBeNull();
    mocks.getWorkspaceAutoSync.mockRejectedValueOnce(new Error("malformed storage"));
    await store.dispatch(applyWorkspaceAutoSync());
    expect(selectWorkspaceAutoSyncEnabled(store.getState())).toBe(false);
    expect(store.getState().uiPrefs.workspaceAutoSync.error).toContain("malformed");
  });

  it("lets in-flight cleanup finish but denies subsequent pull and queued prior-revision work", async () => {
    const store = setup();
    await store.dispatch(applyWorkspaceAutoSync(true));
    const request = store.getState().uiPrefs.workspaceAutoSync.value!;
    let finish!: (value: string) => void;
    mocks.syncWorkspaceHarnessChanges.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    outage(store);
    const running = store.dispatch(runHarnessGitCleanup({ reasonPath: "startup" }));
    await store.dispatch(applyWorkspaceAutoSync(false));
    expect(store.getState().git.isGitSyncRunning).toBe(true);
    finish("cleaned");
    await running;
    expect(store.getState().git.isGitSyncRunning).toBe(false);
    expect(mocks.syncWorkspaceOnPiStart).not.toHaveBeenCalled();
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain(
      "Could not resolve host",
    );
    await store.dispatch(applyWorkspaceAutoSync(true));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "old queued callback", request }));
    expect(mocks.syncWorkspaceHarnessChanges).toHaveBeenCalledTimes(1);
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "new startup" }));
    expect(mocks.syncWorkspaceHarnessChanges).toHaveBeenCalledTimes(2);
    expect(mocks.syncWorkspaceOnPiStart).toHaveBeenCalledTimes(1);
  });

  it("native skips and late Pi completions retain the original Git diagnostic", async () => {
    const store = setup();
    await store.dispatch(applyWorkspaceAutoSync(true));
    outage(store);
    const original = store.getState().git.currentGitSyncDiagnostic;
    const effects = createSessionEffects(store.dispatch, "/a");
    mocks.syncWorkspaceOnPiStart.mockResolvedValueOnce(AUTO_SYNC_SKIPPED);
    effects.gitSucceeded(await effects.startGitSync());
    expect(store.getState().git.currentGitSyncDiagnostic).toBe(original);
    const result = await effects.startGitSync();
    await store.dispatch(applyWorkspaceAutoSync(false));
    effects.gitSucceeded(result);
    effects.gitFailed(new Error("late failure"));
    expect(store.getState().git.currentGitSyncDiagnostic).toBe(original);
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
    await store.dispatch(applyWorkspaceAutoSync(true));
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
    await store.dispatch(applyWorkspaceAutoSync(true));
    const effects = createSessionEffects(store.dispatch, "/a");
    await effects.startGitSync();
    outage(store);
    const newer = store.getState().git.currentGitSyncDiagnostic;
    effects.gitSucceeded("up to date");
    effects.gitFailed(new Error("older failure"));
    expect(store.getState().git.currentGitSyncDiagnostic).toBe(newer);
  });

  it.each([false, true])("preserves build safety for requested choice %s", async (enabled) => {
    const store = setup();
    await store.dispatch(applyWorkspaceAutoSync(enabled));
    for (const dev of [false, true])
      for (const flag of ["", "1"]) {
        vi.stubEnv("DEV", dev);
        vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", flag);
        expect(selectWorkspaceAutoSyncEnabled(store.getState())).toBe(
          enabled && (!dev || flag === "1"),
        );
        expect(autoSyncEnvironmentAllowed({ DEV: dev, VITE_PIVAN_DEV_NATIVE_GIT_SYNC: flag })).toBe(
          !dev || flag === "1",
        );
      }
  });
});
