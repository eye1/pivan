import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { gitSlice } from "../features/git/state/gitSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { resolveAutoSyncFixture } from "./factories/workspaceAutoSync";
import { createTestStore } from "./factories/index";
import {
  loadAllGitStatus,
  loadDiff,
  commitAndPushRepo,
  commitAndPushSelectedRepo,
  flushPendingGitSync,
  runHarnessGitCleanup,
} from "../features/git/commands";

const { gitSyncPathMarked } = gitSlice.actions;

const {
  mockListAllGitChanges,
  mockReadGitHeadFile,
  mockReadGitImage,
  mockReadGitWorkingTreeFile,
  mockCommitAndPushAll,
  mockCommitAndPushSelected,
  mockSyncWorkspaceOnPiStart,
  mockSyncWorkspaceOnPiTurnDone,
  mockSyncWorkspaceHarnessChanges,
  mockScanCurrentWorkspace,
} = vi.hoisted(() => ({
  mockListAllGitChanges: vi.fn(),
  mockReadGitHeadFile: vi.fn(),
  mockReadGitImage: vi.fn(),
  mockReadGitWorkingTreeFile: vi.fn(),
  mockCommitAndPushAll: vi.fn(),
  mockCommitAndPushSelected: vi.fn(),
  mockSyncWorkspaceOnPiStart: vi.fn(),
  mockSyncWorkspaceOnPiTurnDone: vi.fn(),
  mockSyncWorkspaceHarnessChanges: vi.fn(),
  mockScanCurrentWorkspace: vi.fn(),
}));

vi.mock("../services/git", () => ({
  listAllGitChanges: () => mockListAllGitChanges(),
  readGitHeadFile: (path: string) => mockReadGitHeadFile(path),
  readGitImage: (path: string) => mockReadGitImage(path),
  readGitWorkingTreeFile: (path: string) => mockReadGitWorkingTreeFile(path),
  commitAndPushAll: (path: string, message?: string) => mockCommitAndPushAll(path, message),
  commitAndPushSelected: (path: string, selectedPaths: string[], message: string) =>
    mockCommitAndPushSelected(path, selectedPaths, message),
  syncWorkspaceOnPiStart: () => mockSyncWorkspaceOnPiStart(),
  syncWorkspaceOnPiTurnDone: (pendingPaths: string[]) =>
    mockSyncWorkspaceOnPiTurnDone(pendingPaths),
  syncWorkspaceHarnessChanges: () => mockSyncWorkspaceHarnessChanges(),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScanCurrentWorkspace(),
}));

function createStore() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
  resolveAutoSyncFixture(store.dispatch);
  return store;
}

const INDEX_LOCK_ERROR =
  "Git command failed in /ws: fatal: Unable to create '/ws/.git/index.lock': File exists. Another git process seems to be running in this repository.";
const UNPUSHED_COMMITS_ERROR =
  "Primary checkout has 1 unpushed commit(s); refusing to move main before harness sync.";
const DIRTY_REBASE_ERROR =
  "Git command failed in /ws: error: cannot pull with rebase: You have unstaged changes.";

describe("gitThunks", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    vi.clearAllMocks();
    mockListAllGitChanges.mockReset();
    mockReadGitHeadFile.mockReset();
    mockReadGitImage.mockReset();
    mockReadGitWorkingTreeFile.mockReset();
    mockCommitAndPushAll.mockReset();
    mockCommitAndPushSelected.mockReset();
    mockSyncWorkspaceOnPiStart.mockReset();
    mockSyncWorkspaceOnPiTurnDone.mockReset();
    mockSyncWorkspaceHarnessChanges.mockReset();
    mockScanCurrentWorkspace.mockReset();
    mockScanCurrentWorkspace.mockResolvedValue({ root: "/ws", epics: [], repos: [] });
    mockSyncWorkspaceOnPiStart.mockResolvedValue("Workspace already up to date.");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  describe("native failure policy smoke", () => {
    const consumers = ["pi-turn-done", "harness-cleanup"] as const;
    function run(store: ReturnType<typeof createStore>, source: (typeof consumers)[number]) {
      return source === "pi-turn-done"
        ? store.dispatch(flushPendingGitSync({ sessionId: "smoke" }))
        : store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    }
    function backend(source: (typeof consumers)[number]) {
      return source === "pi-turn-done"
        ? mockSyncWorkspaceOnPiTurnDone
        : mockSyncWorkspaceHarnessChanges;
    }
    function readyStore() {
      const store = createStore();
      store.dispatch(gitSyncPathMarked("/ws/README.md"));
      mockListAllGitChanges.mockResolvedValue([]);
      return store;
    }

    it.each(consumers)(
      "%s preserves exact diagnostics, one-time emission, kind changes and recovery",
      async (source) => {
        const store = readyStore();
        backend(source).mockRejectedValue(new Error(INDEX_LOCK_ERROR));
        await run(store, source);
        expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
        await run(store, source);
        const lockDiagnostic = store.getState().git.currentGitSyncDiagnostic;
        expect(lockDiagnostic).toEqual({
          kind: "index-lock",
          indexPath: "/ws/.git/index",
          source,
          severity: "info",
          message:
            source === "pi-turn-done"
              ? "Git reported index-lock contention, so Pi git sync paused."
              : "Git reported index-lock contention during harness cleanup.",
          detail:
            "This is a historical error, not proof of a current lock or live holder. Pivan will retry automatically.",
          retryable: true,
          updatedAt: expect.any(Number),
        });
        await run(store, source);
        expect(store.getState().git.currentGitSyncDiagnostic).toBe(lockDiagnostic);

        backend(source).mockRejectedValue(new Error(DIRTY_REBASE_ERROR));
        const threshold = source === "pi-turn-done" ? 2 : 3;
        for (let count = 1; count < threshold; count += 1) {
          await run(store, source);
          expect(store.getState().git.currentGitSyncDiagnostic).toBe(lockDiagnostic);
        }
        await run(store, source);
        const dirtyDiagnostic = store.getState().git.currentGitSyncDiagnostic;
        expect(dirtyDiagnostic).toEqual({
          source,
          severity: source === "pi-turn-done" ? "info" : "error",
          message:
            source === "pi-turn-done"
              ? "The primary Pivan checkout is temporarily busy with local changes, so Pi git sync paused."
              : "Scheduled harness cleanup is still blocked because the primary Pivan checkout has local changes and Git refused to rebase.",
          detail:
            source === "pi-turn-done"
              ? "Pivan will retry automatically; no action is needed unless this keeps happening."
              : "Pivan retried the cleanup several times and will keep retrying; commit or move the local changes, or wait for the condition to clear, then retry sync.",
          retryable: source === "pi-turn-done",
          updatedAt: expect.any(Number),
        });
        await run(store, source);
        expect(store.getState().git.currentGitSyncDiagnostic).toBe(dirtyDiagnostic);
        expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
        expect(mockSyncWorkspaceOnPiStart).not.toHaveBeenCalled();
        expect(mockScanCurrentWorkspace).not.toHaveBeenCalled();

        backend(source).mockResolvedValue("Workspace already up to date.");
        await run(store, source);
        expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
        expect(store.getState().git.pendingGitSyncPaths).toEqual(
          source === "pi-turn-done" ? [] : ["/ws/README.md"],
        );
        store.dispatch(gitSyncPathMarked("/ws/README.md"));
        backend(source).mockRejectedValue(new Error(DIRTY_REBASE_ERROR));
        await run(store, source);
        expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
        expect(store.getState().uiPrefs.notifications).toEqual([]);
        expect(mockListAllGitChanges).toHaveBeenCalledTimes(threshold + 6);
      },
    );

    it.each(consumers)(
      "%s resets episodes on network and persistent failure, preserving fallback copy",
      async (source) => {
        const store = readyStore();
        for (const error of ["Could not resolve host: github.com", "Push FAILED"]) {
          backend(source).mockRejectedValue(new Error(INDEX_LOCK_ERROR));
          await run(store, source);
          await run(store, source);
          store.dispatch(gitSlice.actions.gitSyncDiagnosticCleared());
          backend(source).mockRejectedValue(new Error(error));
          await run(store, source);
          {
            expect(store.getState().git.currentGitSyncDiagnostic).toEqual({
              source,
              severity: "error",
              message:
                source === "pi-turn-done"
                  ? `Pi git sync failed: ${error}`
                  : `Workspace operational sync blocked: ${JSON.stringify(error)}. Cleanup trigger (not necessarily the cause): "scheduled-refresh".`,
              retryable: false,
              updatedAt: expect.any(Number),
            });
          }
          store.dispatch(gitSlice.actions.gitSyncDiagnosticCleared());
          backend(source).mockRejectedValue(new Error(INDEX_LOCK_ERROR));
          await run(store, source);
          expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
          expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
        }
        backend(source).mockResolvedValue("Workspace already up to date.");
        await run(store, source);
        expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
      },
    );

    it.each(consumers)(
      "%s neither advances nor resets the other consumer's episode",
      async (source) => {
        const other = source === "pi-turn-done" ? "harness-cleanup" : "pi-turn-done";
        const store = readyStore();
        // Initialize both module-owned histories through their existing success-reset seam.
        backend(source).mockResolvedValue("Workspace already up to date.");
        await run(store, source);
        backend(other).mockResolvedValue("Workspace already up to date.");
        store.dispatch(gitSyncPathMarked("/ws/README.md"));
        await run(store, other);
        store.dispatch(gitSyncPathMarked("/ws/README.md"));
        backend(source).mockRejectedValue(new Error(INDEX_LOCK_ERROR));
        backend(other).mockRejectedValue(new Error(INDEX_LOCK_ERROR));
        await run(store, source);
        await run(store, other);
        expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
        await run(store, source);
        expect(store.getState().git.currentGitSyncDiagnostic?.source).toBe(source);
        backend(source).mockResolvedValue("Workspace already up to date.");
        await run(store, source);
        store.dispatch(gitSyncPathMarked("/ws/README.md"));
        await run(store, other);
        expect(store.getState().git.currentGitSyncDiagnostic?.source).toBe(other);
      },
    );

    it.each(consumers)(
      "%s preserves in-flight skip and initial reset before that skip",
      async (source) => {
        const store = readyStore();
        backend(source).mockRejectedValue(new Error(INDEX_LOCK_ERROR));
        await run(store, source);
        store.dispatch(gitSlice.actions.gitSyncStarted({ attemptedAt: 1 }));
        await run(store, source);
        expect(backend(source)).toHaveBeenCalledTimes(1);
        store.dispatch(gitSlice.actions.gitSyncFailed());
        await run(store, source);
        expect(store.getState().git.currentGitSyncDiagnostic?.severity).toBe("info");

        const initial = readyStore();
        const skipped = createTestStore({
          ...initial.getState(),
          git: { ...initial.getState().git, isGitSyncRunning: true },
        });
        await run(skipped, source);
        expect(backend(source)).toHaveBeenCalledTimes(2);
        skipped.dispatch(gitSlice.actions.gitSyncStarted({ attemptedAt: 1 }));
        skipped.dispatch(gitSlice.actions.gitSyncFailed());
        await run(skipped, source);
        expect(skipped.getState().git.currentGitSyncDiagnostic).toBeNull();
      },
    );

    it("classifies transient failures before network errors and keeps cleanup/pull/status order", async () => {
      const store = readyStore();
      mockSyncWorkspaceHarnessChanges.mockRejectedValue(
        new Error(`${INDEX_LOCK_ERROR}; Could not resolve host: github.com`),
      );
      await run(store, "harness-cleanup");
      expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
      const calls: string[] = [];
      mockSyncWorkspaceHarnessChanges.mockImplementation(async () => {
        expect(store.getState().git.isGitSyncRunning).toBe(true);
        calls.push("cleanup");
        return "⚠️ Cleanup warning";
      });
      mockSyncWorkspaceOnPiStart.mockImplementation(async () => {
        calls.push("pull");
        return "⚠️ Pull warning";
      });
      mockScanCurrentWorkspace.mockImplementation(async () => {
        expect(store.getState().git.isGitSyncRunning).toBe(false);
        calls.push("workspace");
        return { root: "/ws", epics: [], repos: [] };
      });
      mockListAllGitChanges.mockImplementation(async () => {
        calls.push("status");
        return [];
      });
      await run(store, "harness-cleanup");
      expect(calls).toEqual(["cleanup", "pull", "workspace", "status"]);
      expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
        source: "harness-cleanup",
        severity: "warning",
        message: "⚠️ Cleanup warning",
        retryable: false,
      });
    });
  });

  it("protects connected refresh → diff → burst → failure/recovery without changing UI intent", async () => {
    const store = createStore();
    const statuses = [
      {
        repoRoot: "/ws",
        branch: "main",
        files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
      },
    ];
    mockListAllGitChanges.mockResolvedValue(statuses);
    mockReadGitHeadFile.mockResolvedValue("before");
    mockReadGitWorkingTreeFile.mockResolvedValue("after");
    await store.dispatch(loadAllGitStatus());
    await store.dispatch(loadDiff({ path: "/ws/README.md" }));
    const intent = {
      selection: store.getState().selection,
      tabs: store.getState().tabs,
      live: store.getState().harness.liveCockpitSessionId,
      visible: store.getState().uiPrefs.cockpitVisible,
    };
    let finish!: (value: typeof statuses) => void;
    mockListAllGitChanges.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const scanning = store.dispatch(loadAllGitStatus({ background: true }));
    await store.dispatch(loadAllGitStatus({ background: true }));
    await store.dispatch(loadAllGitStatus({ background: true }));
    expect(store.getState().git.isLoadingAllReposGitStatus).toBe(false);
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(2);
    finish(statuses);
    await scanning;
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(3);
    store.dispatch(gitSyncPathMarked("/ws/README.md"));
    mockSyncWorkspaceOnPiTurnDone.mockRejectedValue(new Error(INDEX_LOCK_ERROR));
    await store.dispatch(flushPendingGitSync({ sessionId: "connected" }));
    await store.dispatch(flushPendingGitSync({ sessionId: "connected" }));
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      severity: "info",
      retryable: true,
    });
    expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
    mockSyncWorkspaceOnPiTurnDone.mockResolvedValue("Workspace already up to date.");
    await store.dispatch(flushPendingGitSync({ sessionId: "connected" }));
    expect(store.getState().git).toMatchObject({
      selectedDiffPath: "/ws/README.md",
      diffOriginalContent: "before",
      diffModifiedContent: "after",
      currentGitSyncDiagnostic: null,
      pendingGitSyncPaths: [],
      isGitSyncRunning: false,
      inventory: { statuses, phase: "ready", error: null },
    });
    expect({
      selection: store.getState().selection,
      tabs: store.getState().tabs,
      live: store.getState().harness.liveCockpitSessionId,
      visible: store.getState().uiPrefs.cockpitVisible,
    }).toEqual(intent);
    expect(mockCommitAndPushAll).not.toHaveBeenCalled();
    expect(mockCommitAndPushSelected).not.toHaveBeenCalled();
  });

  it("loadAllGitStatus stores grouped repo status and selects the first changed file", async () => {
    mockListAllGitChanges.mockResolvedValue([
      {
        repoRoot: "/ws",
        branch: "main",
        files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
      },
      {
        repoRoot: "/ws/repos/km-payment",
        branch: "dev",
        files: [
          {
            path: "/ws/repos/km-payment/src/main.ts",
            repoRelativePath: "km-payment/src/main.ts",
            status: "??",
          },
        ],
      },
    ]);

    const store = createStore();
    await store.dispatch(loadAllGitStatus());

    const state = store.getState();
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(1);
    expect(state.git.allReposGitStatus).toHaveLength(2);
    expect(state.git.selectedDiffPath).toBe("/ws/README.md");
    expect(state.git.isLoadingAllReposGitStatus).toBe(false);
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it.each(["PNG", "jpg", "JPEG", "gif", "webp", "bmp"])(
    "routes %s to binary-safe preview only",
    async (extension) => {
      const preview = { kind: "image", source: "working-tree", mime: "image/png", data: "saved" };
      mockReadGitImage.mockResolvedValue(preview);
      const store = createStore();
      await store.dispatch(loadDiff({ path: `/image.${extension}` }));
      expect(store.getState().git.diffPreview).toEqual(preview);
      expect(mockReadGitHeadFile).not.toHaveBeenCalled();
      expect(mockReadGitWorkingTreeFile).not.toHaveBeenCalled();
      const previous = store.getState().git.diffPreview;
      mockReadGitImage.mockResolvedValue({ ...preview });
      await store.dispatch(loadDiff({ path: `/image.${extension}` }));
      expect(store.getState().git.diffPreview).toBe(previous);
    },
  );

  it("retains image while refreshing, rejects stale loads and clears on workspace/text switches", async () => {
    const store = createStore();
    const preview = { kind: "image", source: "working-tree", mime: "image/png", data: "old" };
    mockReadGitImage.mockResolvedValue(preview);
    await store.dispatch(loadDiff({ path: "/a.png" }));
    let resolve!: (value: unknown) => void;
    mockReadGitImage.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const pending = store.dispatch(loadDiff({ path: "/a.png" }));
    expect(store.getState().git.diffPreview).toEqual(preview);
    mockReadGitImage.mockResolvedValue({ ...preview, data: "new", source: "head" });
    await store.dispatch(loadDiff({ path: "/a.png" }));
    resolve(preview);
    await pending;
    expect(store.getState().git.diffPreview).toMatchObject({ data: "new", source: "head" });
    mockReadGitImage.mockRejectedValue(new Error("Permission denied"));
    await store.dispatch(loadDiff({ path: "/a.png" }));
    expect(store.getState().git.diffPreview).toMatchObject({
      kind: "fallback",
      reason: "unreadable",
    });
    expect(store.getState().git.diffNotice).toBeNull();
    mockReadGitHeadFile.mockResolvedValue("<svg/>");
    mockReadGitWorkingTreeFile.mockResolvedValue("<svg/>");
    await store.dispatch(loadDiff({ path: "/a.svg" }));
    expect(store.getState().git.diffPreview).toBeNull();
    mockReadGitImage.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const late = store.dispatch(loadDiff({ path: "/a.png" }));
    store.dispatch(workspaceLoaded({ root: "/other", epics: [], repos: [] }));
    resolve(preview);
    await late;
    expect(store.getState().git.diffPreview).toBeNull();
  });

  it("uses a fallback instead of text rows or deletion for unsupported binaries", async () => {
    mockReadGitHeadFile.mockResolvedValue(null);
    mockReadGitWorkingTreeFile.mockRejectedValue("Unsupported binary Git preview");
    const store = createStore();
    await store.dispatch(loadDiff({ path: "/archive.bin" }));
    expect(store.getState().git.diffPreview).toMatchObject({
      kind: "fallback",
      reason: "unsupported",
    });
    expect(store.getState().git.diffNotice).toBeNull();
  });

  it("loadDiff renders modified Application Support worktree content without a deletion notice", async () => {
    const path =
      "/Users/test/Library/Application Support/com.pivan.app/worktrees/repo/task/src/App.tsx";
    mockReadGitHeadFile.mockResolvedValue("before\n");
    mockReadGitWorkingTreeFile.mockResolvedValue("after\n");
    const store = createStore();

    await store.dispatch(loadDiff({ path }));

    expect(mockReadGitHeadFile).toHaveBeenCalledWith(path);
    expect(mockReadGitWorkingTreeFile).toHaveBeenCalledWith(path);
    expect(store.getState().git.diffOriginalContent).toBe("before\n");
    expect(store.getState().git.diffModifiedContent).toBe("after\n");
    expect(store.getState().git.diffNotice).toBeNull();
  });

  it("retains content and notice during revalidation and commits changed HEAD/working data atomically", async () => {
    const store = createStore();
    mockReadGitHeadFile.mockResolvedValue(null);
    mockReadGitWorkingTreeFile.mockResolvedValue("new file");
    await store.dispatch(loadDiff({ path: "/a.ts" }));
    let resolve!: (value: string) => void;
    mockReadGitHeadFile.mockResolvedValue("committed file");
    mockReadGitWorkingTreeFile.mockReturnValue(
      new Promise<string>((r) => {
        resolve = r;
      }),
    );
    const pending = store.dispatch(loadDiff({ path: "/a.ts" }));
    expect(store.getState().git).toMatchObject({
      isLoadingDiff: true,
      diffOriginalContent: "",
      diffModifiedContent: "new file",
      diffNotice: "New file — no HEAD version yet.",
    });
    const snapshots: unknown[] = [];
    const unsubscribe = store.subscribe(() => snapshots.push(store.getState().git));
    resolve("updated file");
    await pending;
    unsubscribe();
    expect(store.getState().git).toMatchObject({
      isLoadingDiff: false,
      diffOriginalContent: "committed file",
      diffModifiedContent: "updated file",
      diffNotice: null,
    });
    for (const snapshot of snapshots)
      expect(snapshot).not.toMatchObject({
        diffModifiedContent: "updated file",
        diffNotice: "New file — no HEAD version yet.",
      });
  });

  it.each([false, true])(
    "ignores superseded same-path results including deletion notices (reject=%s)",
    async (rejectOld) => {
      const store = createStore();
      let resolve!: (value: string) => void;
      let reject!: (error: Error) => void;
      mockReadGitHeadFile.mockResolvedValue("head");
      mockReadGitWorkingTreeFile.mockReturnValueOnce(
        new Promise<string>((yes, no) => {
          resolve = yes;
          reject = no;
        }),
      );
      const old = store.dispatch(loadDiff({ path: "/a.ts" }));
      mockReadGitWorkingTreeFile.mockResolvedValue("latest");
      await store.dispatch(loadDiff({ path: "/a.ts" }));
      const latest = store.getState().git;
      if (rejectOld) reject(new Error("missing"));
      else resolve("stale");
      await old;
      expect(store.getState().git).toBe(latest);
    },
  );

  it("clears cross-path data and rejects A→B→A late completions", async () => {
    const store = createStore();
    mockReadGitHeadFile.mockResolvedValue("head");
    mockReadGitWorkingTreeFile.mockResolvedValue("a loaded");
    await store.dispatch(loadDiff({ path: "/a.ts" }));
    let resolve!: (value: string) => void;
    mockReadGitWorkingTreeFile.mockReturnValueOnce(
      new Promise<string>((r) => {
        resolve = r;
      }),
    );
    const pending = store.dispatch(loadDiff({ path: "/b.ts" }));
    expect(store.getState().git).toMatchObject({
      selectedDiffPath: "/b.ts",
      isLoadingDiff: true,
      diffOriginalContent: null,
      diffModifiedContent: null,
      diffNotice: null,
    });
    mockReadGitWorkingTreeFile.mockResolvedValue("a latest");
    await store.dispatch(loadDiff({ path: "/a.ts" }));
    resolve("b late");
    await pending;
    expect(store.getState().git).toMatchObject({
      selectedDiffPath: "/a.ts",
      diffModifiedContent: "a latest",
      isLoadingDiff: false,
    });
  });

  it("loadDiff preserves new-file content and notice", async () => {
    mockReadGitHeadFile.mockResolvedValue(null);
    mockReadGitWorkingTreeFile.mockResolvedValue("new\n");
    const store = createStore();

    await store.dispatch(loadDiff({ path: "/app-worktree/new.txt" }));

    expect(store.getState().git.diffOriginalContent).toBe("");
    expect(store.getState().git.diffModifiedContent).toBe("new\n");
    expect(store.getState().git.diffNotice).toBe("New file — no HEAD version yet.");
  });

  it("loadDiff preserves deleted-file content and notice", async () => {
    mockReadGitHeadFile.mockResolvedValue("deleted\n");
    mockReadGitWorkingTreeFile.mockRejectedValue(new Error("Not a file"));
    const store = createStore();

    await store.dispatch(loadDiff({ path: "/app-worktree/deleted.txt" }));

    expect(store.getState().git.diffOriginalContent).toBe("deleted\n");
    expect(store.getState().git.diffModifiedContent).toBe("");
    expect(store.getState().git.diffNotice).toBe(
      "File missing in working tree — showing deletion against HEAD.",
    );
  });

  it("background loadAllGitStatus does not set isLoadingAllReposGitStatus", async () => {
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    // Intercept intermediate state mid-thunk to confirm loading flag never toggled.
    let loadingDuringFetch = false;
    const orig = mockListAllGitChanges.getMockImplementation()!;
    mockListAllGitChanges.mockImplementation(async () => {
      loadingDuringFetch = store.getState().git.isLoadingAllReposGitStatus;
      return orig();
    });
    await store.dispatch(loadAllGitStatus({ background: true }));
    expect(loadingDuringFetch).toBe(false);
    expect(store.getState().git.isLoadingAllReposGitStatus).toBe(false);
  });

  it("throttles watcher-driven background git status refreshes to one per 10 seconds", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(loadAllGitStatus({ background: true, throttle: true }));
    await store.dispatch(loadAllGitStatus({ background: true, throttle: true }));

    expect(mockListAllGitChanges).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("loadAllGitStatus surfaces a workspace error on failure", async () => {
    mockListAllGitChanges.mockRejectedValue(new Error("scan failed"));

    const store = createStore();
    await store.dispatch(loadAllGitStatus());

    const state = store.getState();
    expect(state.git.isLoadingAllReposGitStatus).toBe(false);
    expect(state.uiPrefs.workspaceError).toContain("load all git status");
  });

  it("flushPendingGitSync skips native sync when no paths are eligible", async () => {
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/repohub-gui/src/App.tsx"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));

    expect(mockSyncWorkspaceOnPiTurnDone).not.toHaveBeenCalled();
    expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/repohub-gui/src/App.tsx"]);
  });

  it("flushPendingGitSync is disabled by default in dev builds", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));

    expect(mockSyncWorkspaceOnPiTurnDone).not.toHaveBeenCalled();
    expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
    expect(store.getState().git.isGitSyncRunning).toBe(false);
  });

  it("flushPendingGitSync sends only harness paths and clears them on success", async () => {
    mockSyncWorkspaceOnPiTurnDone.mockResolvedValue("Pushed 1 workspace commit(s).");
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));
    store.dispatch(gitSyncPathMarked("/ws/repohub-gui/src/App.tsx"));
    store.dispatch(gitSyncPathMarked("/ws/repos/km-payment/src/index.ts"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));

    expect(mockSyncWorkspaceOnPiTurnDone).toHaveBeenCalledWith(["/ws/README.md"]);
    expect(store.getState().git.pendingGitSyncPaths).toEqual([
      "/ws/repohub-gui/src/App.tsx",
      "/ws/repos/km-payment/src/index.ts",
    ]);
    expect(store.getState().git.isGitSyncRunning).toBe(false);
  });

  it("flushPendingGitSync keeps paths pending and routes failure to the toolbar git diagnostic", async () => {
    mockSyncWorkspaceOnPiTurnDone.mockRejectedValue(new Error("push failed"));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));

    expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "pi-turn-done",
      severity: "error",
      message: "Pi git sync failed: push failed",
      retryable: false,
    });
  });

  it("flushPendingGitSync suppresses the first transient dirty-rebase failure", async () => {
    mockSyncWorkspaceOnPiTurnDone.mockRejectedValue(new Error(DIRTY_REBASE_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));

    expect(store.getState().git.pendingGitSyncPaths).toEqual(["/ws/README.md"]);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(1);
  });

  it("flushPendingGitSync routes repeated index.lock failures to the toolbar git diagnostic", async () => {
    mockSyncWorkspaceOnPiTurnDone.mockRejectedValue(new Error(INDEX_LOCK_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "pi-turn-done",
      severity: "info",
      kind: "index-lock",
      message: expect.stringContaining("reported index-lock contention"),
      retryable: true,
    });
  });

  it("flushPendingGitSync routes repeated dirty-rebase failures to the toolbar git diagnostic", async () => {
    mockSyncWorkspaceOnPiTurnDone.mockRejectedValue(new Error(DIRTY_REBASE_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    const diagnostic = store.getState().git.currentGitSyncDiagnostic;
    expect(diagnostic).toMatchObject({
      source: "pi-turn-done",
      severity: "info",
      retryable: true,
    });
    expect(diagnostic?.message).toContain("temporarily busy with local changes");
    expect(diagnostic?.detail).toContain("Pivan will retry automatically");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("stash");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("discard");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("force");
  });

  it("flushPendingGitSync resets dirty-rebase suppression and clears transient diagnostic after success", async () => {
    mockSyncWorkspaceOnPiTurnDone
      .mockRejectedValueOnce(new Error(DIRTY_REBASE_ERROR))
      .mockRejectedValueOnce(new Error(DIRTY_REBASE_ERROR))
      .mockResolvedValueOnce("Pushed 1 workspace commit(s).")
      .mockRejectedValueOnce(new Error(DIRTY_REBASE_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "pi-turn-done",
      severity: "info",
    });

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();

    store.dispatch(gitSyncPathMarked("/ws/trace.md"));
    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
  });

  it("flushPendingGitSync preserves persistent errors for non-transient failures after a transient episode", async () => {
    mockSyncWorkspaceOnPiTurnDone
      .mockRejectedValueOnce(new Error(DIRTY_REBASE_ERROR))
      .mockRejectedValueOnce(new Error(DIRTY_REBASE_ERROR))
      .mockRejectedValueOnce(new Error("push failed"));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({ severity: "info" });

    await store.dispatch(flushPendingGitSync({ sessionId: "sid-1" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "pi-turn-done",
      severity: "error",
      message: "Pi git sync failed: push failed",
    });
  });

  it("runHarnessGitCleanup invokes native harness cleanup, pulls origin, and refreshes workspace state", async () => {
    mockSyncWorkspaceHarnessChanges.mockResolvedValue("Pushed 1 workspace commit(s).");
    mockSyncWorkspaceOnPiStart.mockResolvedValue("Pulled 2 remote commit(s).");
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(mockSyncWorkspaceHarnessChanges).toHaveBeenCalledTimes(1);
    expect(mockSyncWorkspaceOnPiStart).toHaveBeenCalledTimes(1);
    expect(mockScanCurrentWorkspace).toHaveBeenCalledTimes(1);
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(1);
    expect(store.getState().git.isGitSyncRunning).toBe(false);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
  });

  it("runHarnessGitCleanup surfaces actionable warnings when origin pull needs human action", async () => {
    mockSyncWorkspaceHarnessChanges.mockResolvedValue(
      "Operational state already matches main; nothing to push.",
    );
    mockSyncWorkspaceOnPiStart.mockResolvedValue(
      "⚠️ Workspace is 3 commit(s) behind and 0 commit(s) ahead on main; native pull stopped because local dirty files could be overwritten. Dirty files: operator-notes.md (M, user/source). Next: Review, commit, or move the listed local file(s), then retry sync.",
    );
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "warning",
    });
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain(
      "native pull stopped because local dirty files could be overwritten",
    );
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain("operator-notes.md");
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain("Next: Review");
  });

  it("runHarnessGitCleanup keeps safe auto-resolved pull messages quiet", async () => {
    mockSyncWorkspaceHarnessChanges.mockResolvedValue(
      "Operational state already matches main; nothing to push.",
    );
    mockSyncWorkspaceOnPiStart.mockResolvedValue(
      "Pulled 3 remote commit(s) and preserved local dirty file(s).",
    );
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
  });

  it("runHarnessGitCleanup is disabled by default in dev builds", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(mockSyncWorkspaceHarnessChanges).not.toHaveBeenCalled();
    expect(mockSyncWorkspaceOnPiStart).not.toHaveBeenCalled();
    expect(mockListAllGitChanges).not.toHaveBeenCalled();
    expect(store.getState().git.isGitSyncRunning).toBe(false);
  });

  it("runHarnessGitCleanup suppresses the first transient index.lock cleanup failure", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error(INDEX_LOCK_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(store.getState().git.isGitSyncRunning).toBe(false);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(1);
  });

  it("runHarnessGitCleanup routes persistent index.lock cleanup failures to the toolbar git diagnostic", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error(INDEX_LOCK_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/trace.md" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/checklist.md" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    const diagnostic = store.getState().git.currentGitSyncDiagnostic;
    expect(diagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "info",
      retryable: true,
    });
    expect(diagnostic?.message).toContain("Git reported index-lock contention");
    expect(diagnostic?.kind).toBe("index-lock");
    expect(diagnostic?.message).not.toContain("is holding");
    expect(diagnostic?.detail).toContain("Pivan will retry automatically");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("remove");
  });

  it("runHarnessGitCleanup resets index.lock suppression after a successful cleanup", async () => {
    mockSyncWorkspaceHarnessChanges
      .mockRejectedValueOnce(new Error(INDEX_LOCK_ERROR))
      .mockResolvedValueOnce("Operational state already matches main; nothing to push.")
      .mockRejectedValueOnce(new Error(INDEX_LOCK_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/trace.md" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/checklist.md" }));

    expect(mockSyncWorkspaceOnPiStart).toHaveBeenCalledTimes(1);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
  });

  it("runHarnessGitCleanup suppresses the first transient unpushed-commit cleanup failure", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error(UNPUSHED_COMMITS_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(store.getState().git.isGitSyncRunning).toBe(false);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(1);
  });

  it("runHarnessGitCleanup routes persistent unpushed-commit cleanup failures to the toolbar git diagnostic", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error(UNPUSHED_COMMITS_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/trace.md" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/checklist.md" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    const diagnostic = store.getState().git.currentGitSyncDiagnostic;
    expect(diagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "info",
      retryable: true,
    });
    expect(diagnostic?.message).toContain("unpushed local commit");
    expect(diagnostic?.detail).toContain("Pivan will retry automatically");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("force-push");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("rebase");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("discard");
  });

  it("runHarnessGitCleanup resets unpushed-commit suppression after a successful cleanup", async () => {
    mockSyncWorkspaceHarnessChanges
      .mockRejectedValueOnce(new Error(UNPUSHED_COMMITS_ERROR))
      .mockResolvedValueOnce("Operational state already matches main; nothing to push.")
      .mockRejectedValueOnce(new Error(UNPUSHED_COMMITS_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/trace.md" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/checklist.md" }));

    expect(mockSyncWorkspaceOnPiStart).toHaveBeenCalledTimes(1);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
  });

  it("runHarnessGitCleanup keeps scheduled dirty-rebase cleanup failures quiet before retry exhaustion", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error(DIRTY_REBASE_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));

    expect(store.getState().git.isGitSyncRunning).toBe(false);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(2);
  });

  it("runHarnessGitCleanup escalates scheduled dirty-rebase cleanup failures after retry exhaustion", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error(DIRTY_REBASE_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    const diagnostic = store.getState().git.currentGitSyncDiagnostic;
    expect(diagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "error",
      retryable: false,
    });
    expect(diagnostic?.message).toContain("primary Pivan checkout has local changes");
    expect(diagnostic?.detail).toContain("retried the cleanup several times");
    expect(diagnostic?.detail).toContain("commit or move the local changes");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("discard");
    expect(diagnostic?.detail?.toLowerCase()).not.toContain("force");
  });

  it("runHarnessGitCleanup resets scheduled dirty-rebase exhaustion after a successful cleanup", async () => {
    mockSyncWorkspaceHarnessChanges
      .mockRejectedValueOnce(new Error(DIRTY_REBASE_ERROR))
      .mockRejectedValueOnce(new Error(DIRTY_REBASE_ERROR))
      .mockResolvedValueOnce("Operational state already matches main; nothing to push.")
      .mockRejectedValueOnce(new Error(DIRTY_REBASE_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    expect(store.getState().uiPrefs.notifications).toEqual([]);

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    expect(mockSyncWorkspaceOnPiStart).toHaveBeenCalledTimes(1);
    expect(store.getState().uiPrefs.notifications).toEqual([]);

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    expect(store.getState().uiPrefs.notifications).toEqual([]);
  });

  it("runHarnessGitCleanup treats non-scheduled dirty-rebase cleanup failures as persistent errors", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error(DIRTY_REBASE_ERROR));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "error",
      message: `Workspace operational sync blocked: ${JSON.stringify(DIRTY_REBASE_ERROR)}. Cleanup trigger (not necessarily the cause): "/ws/README.md".`,
    });
  });

  it("runHarnessGitCleanup treats a non-matching unpushed/divergence message as a persistent error", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(
      new Error("Primary checkout is 3 commits ahead and 2 behind origin/main."),
    );
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "error",
      message:
        'Workspace operational sync blocked: "Primary checkout is 3 commits ahead and 2 behind origin/main.". Cleanup trigger (not necessarily the cause): "/ws/README.md".',
    });
  });

  it("runHarnessGitCleanup routes a persistent non-lock failure to the toolbar git diagnostic", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error("push failed"));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    const result = await store.dispatch(runHarnessGitCleanup({ reasonPath: "/ws/README.md" }));

    expect(result.type).toBe("git/runHarnessCleanup/fulfilled");
    expect(mockSyncWorkspaceHarnessChanges).toHaveBeenCalledTimes(1);
    expect(store.getState().git.isGitSyncRunning).toBe(false);
    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "error",
      message:
        'Workspace operational sync blocked: "push failed". Cleanup trigger (not necessarily the cause): "/ws/README.md".',
    });
  });

  it("runHarnessGitCleanup identifies retained history rather than the unrelated event path", async () => {
    const cause =
      "Primary checkout has 1 unpushed commit(s); abc123 retained content/input.md (owner E0009/T0006). Review feature-worktree/PR.";
    const trigger = "/ws/epics/E0005-pivan/T1401-other/kanban.json";
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(new Error(cause));
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(gitSyncPathMarked(trigger));
    await store.dispatch(runHarnessGitCleanup({ reasonPath: trigger }));
    const message = store.getState().git.currentGitSyncDiagnostic?.message ?? "";
    expect(message).toBe(
      `Workspace operational sync blocked: ${JSON.stringify(cause)}. Cleanup trigger (not necessarily the cause): ${JSON.stringify(trigger)}.`,
    );
    expect(message.indexOf("E0009/T0006")).toBeLessThan(message.indexOf("T1401-other"));
    expect(store.getState().git.pendingGitSyncPaths).toEqual([trigger]);
  });

  it("runHarnessGitCleanup retains scheduled network failures in the Git diagnostic without toast spam", async () => {
    mockSyncWorkspaceHarnessChanges.mockRejectedValue(
      new Error(
        "ssh: connect to host github.com port 22: Undefined error: 0\nfatal: Could not read from remote repository.",
      ),
    );
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));

    expect(store.getState().uiPrefs.notifications).toEqual([]);
    expect(store.getState().git.currentGitSyncDiagnostic).toMatchObject({
      source: "harness-cleanup",
      severity: "error",
      message: expect.stringContaining("ssh: connect to host github.com port 22"),
      retryable: false,
    });
    expect(mockSyncWorkspaceOnPiStart).not.toHaveBeenCalled();
  });

  it("runHarnessGitCleanup clears its Git diagnostic after a covered successful cleanup", async () => {
    mockSyncWorkspaceHarnessChanges
      .mockRejectedValueOnce(new Error("Could not resolve host: github.com"))
      .mockResolvedValueOnce("Operational state already matches main; nothing to push.");
    mockSyncWorkspaceOnPiStart.mockResolvedValue("Workspace already up to date.");
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain(
      "Could not resolve host",
    );

    await store.dispatch(runHarnessGitCleanup({ reasonPath: "scheduled-refresh" }));
    expect(store.getState().git.currentGitSyncDiagnostic).toBeNull();
  });

  it("retains newer Git diagnostics when an earlier explicit sync completes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100);
    const store = createStore();
    store.dispatch(gitSyncPathMarked("/ws/README.md"));
    let finish!: (value: string) => void;
    mockSyncWorkspaceOnPiTurnDone.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    mockListAllGitChanges.mockResolvedValue([]);
    const running = store.dispatch(flushPendingGitSync({ sessionId: "s" }));
    vi.setSystemTime(200);
    store.dispatch(
      gitSlice.actions.gitSyncDiagnosticSet({
        source: "pi-start",
        severity: "error",
        message: "newer DNS failure",
        retryable: false,
        updatedAt: 200,
      }),
    );
    const newer = store.getState().git.currentGitSyncDiagnostic;
    finish("synced");
    await running;
    expect(store.getState().git.currentGitSyncDiagnostic).toBe(newer);
    expect(store.getState().git.pendingGitSyncPaths).toEqual([]);
    expect(store.getState().git.isGitSyncRunning).toBe(false);
  });

  it("commitAndPushRepo refreshes all-repo status and diff content", async () => {
    mockCommitAndPushAll.mockResolvedValue("Committed and pushed abc123");
    mockListAllGitChanges
      .mockResolvedValueOnce([
        {
          repoRoot: "/ws",
          branch: "main",
          files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
        },
      ])
      .mockResolvedValueOnce([
        {
          repoRoot: "/ws/repos/km-payment",
          branch: "dev",
          files: [
            {
              path: "/ws/repos/km-payment/src/main.ts",
              repoRelativePath: "km-payment/src/main.ts",
              status: "M",
            },
          ],
        },
      ]);
    mockReadGitHeadFile.mockResolvedValue("old content");
    mockReadGitWorkingTreeFile.mockResolvedValue("new content");

    const store = createStore();
    await store.dispatch(loadAllGitStatus());
    const result = await store.dispatch(commitAndPushRepo("/ws"));

    expect(result.type).toBe("git/commitAndPushRepo/fulfilled");
    expect(mockCommitAndPushAll).toHaveBeenCalledWith("/ws", "wip: commit all uncommitted files");
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(2);
    expect(mockReadGitHeadFile).toHaveBeenCalledWith("/ws/repos/km-payment/src/main.ts");
    expect(mockReadGitWorkingTreeFile).toHaveBeenCalledWith("/ws/repos/km-payment/src/main.ts");

    const state = store.getState();
    expect(state.git.selectedDiffPath).toBe("/ws/repos/km-payment/src/main.ts");
    expect(state.git.diffOriginalContent).toBe("old content");
    expect(state.git.diffModifiedContent).toBe("new content");
  });

  it("commitAndPushSelectedRepo commits selected paths and refreshes status/diff content", async () => {
    mockCommitAndPushSelected.mockResolvedValue("Committed and pushed def456");
    mockListAllGitChanges
      .mockResolvedValueOnce([
        {
          repoRoot: "/ws",
          branch: "main",
          files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
        },
      ])
      .mockResolvedValueOnce([
        {
          repoRoot: "/ws",
          branch: "main",
          files: [{ path: "/ws/trace.md", repoRelativePath: "trace.md", status: "M" }],
        },
      ]);
    mockReadGitHeadFile.mockResolvedValue("old trace");
    mockReadGitWorkingTreeFile.mockResolvedValue("new trace");

    const store = createStore();
    await store.dispatch(loadAllGitStatus());
    const result = await store.dispatch(
      commitAndPushSelectedRepo({
        path: "/ws",
        selectedPaths: ["/ws/README.md"],
        message: "wip: selected",
      }),
    );

    expect(result.type).toBe("git/commitAndPushSelectedRepo/fulfilled");
    expect(mockCommitAndPushSelected).toHaveBeenCalledWith(
      "/ws",
      ["/ws/README.md"],
      "wip: selected",
    );
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(2);
    expect(mockReadGitHeadFile).toHaveBeenCalledWith("/ws/trace.md");
    expect(mockReadGitWorkingTreeFile).toHaveBeenCalledWith("/ws/trace.md");
  });
});
