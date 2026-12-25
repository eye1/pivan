import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecoveryAttachment, RecoveryBootstrap } from "../services/frontendRecovery";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../services/frontendRecovery", () => ({
  beginFrontendRecovery: vi.fn(),
  captureRecoveryEffectsFence: vi.fn().mockResolvedValue({ publications: [], ready: [] }),
  listFrontendRecovery: vi.fn(),
  attachFrontendRecovery: vi.fn(),
  saveFrontendRecovery: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/piRpcEvents", () => ({
  bufferPiRecovery: vi
    .fn()
    .mockImplementation(async () => ({ dispose: vi.fn(), release: vi.fn() })),
}));

const bootstrap: RecoveryBootstrap = {
  backendId: "native-one",
  workspaceRoot: "/fixture",
  lease: { document: 2, workspaceEpoch: 1 },
  checkpoint: {
    schemaVersion: 1,
    epicId: "E0001",
    taskPath: null,
    sessionId: "survivor",
    surface: "editor",
    recents: [
      {
        path: "/fixture/readme.md",
        source: "project",
        position: { scrollTop: 42, cursorLine: 7, cursorColumn: 2 },
      },
    ],
  },
};
const attachment: RecoveryAttachment = {
  toolBoundaryGuardEnabled: false,
  sequence: 42,
  runtime: {
    sessionFile: "/history/session.jsonl",
    sessionName: "Same worker",
    isStreaming: true,
    isCompacting: false,
    pendingMessageCount: 0,
  },
  history: {
    sessionPath: "/history/session.jsonl",
    entries: [{ type: "text", delta: "Before reset", ts: 1 }],
  },
  partial: { content: [{ type: "text", text: "Still streaming" }] },
  tools: [],
  question: { id: "question-1", method: "input", title: "Your choice" },
  compacting: false,
  running: true,
};
let dispose: (() => void) | undefined;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
});

async function start(
  cold = false,
  sessions?: Array<{ sessionId: string; cockpitSessionId: number; context: null }>,
  checkpoint = bootstrap.checkpoint,
) {
  const api = await import("../services/frontendRecovery");
  vi.mocked(api.saveFrontendRecovery).mockReset().mockResolvedValue(undefined);
  vi.mocked(api.beginFrontendRecovery).mockResolvedValue({
    ...bootstrap,
    checkpoint: cold ? null : checkpoint,
  });
  vi.mocked(api.listFrontendRecovery).mockResolvedValue(
    cold ? [] : (sessions ?? [{ sessionId: "survivor", cockpitSessionId: 24, context: null }]),
  );
  vi.mocked(api.attachFrontendRecovery).mockResolvedValue(attachment);
  const { store } = await import("../store/store");
  const recovery = await import("../app/frontendRecovery");
  const { workspaceSlice } = await import("../features/workspace/state/workspaceSlice");
  dispose = recovery.startFrontendRecovery(store);
  store.dispatch(
    workspaceSlice.actions.workspaceLoaded({
      root: "/fixture",
      repos: [],
      epics: [
        { id: "E0001", slug: "epic", path: "/fixture/epics/E0001", statusText: null, tasks: [] },
      ],
    }),
  );
  await vi.advanceTimersByTimeAsync(0);
  return { api, store, recovery, workspaceSlice };
}

describe("same-native frontend bootstrap", () => {
  it("projects a surviving off guard without configuration writes or replacement startup", async () => {
    const { store, recovery } = await start();
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    expect(store.getState().piRpc.sessions.survivor.toolBoundaryGuard?.enabled).toBe(false);
    const { invoke } = await import("@tauri-apps/api/core");
    expect(
      vi
        .mocked(invoke)
        .mock.calls.some(
          ([command]) =>
            command === "set_tool_boundary_guard_enabled" || command === "pi_rpc_start_session",
        ),
    ).toBe(false);
  });
  it("captures bounded pending observations even without new semantic events", async () => {
    const { api, store, recovery } = await start();
    const { measurementFixture, callStatisticsFixture } =
      await import("./factories/piResponseMeasurement");
    vi.mocked(api.attachFrontendRecovery).mockResolvedValueOnce({
      ...attachment,
      measurement: measurementFixture({
        generation: 7,
        callStatistics: callStatisticsFixture({ sessionPath: attachment.runtime.sessionFile }),
      }),
    });
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await vi.advanceTimersByTimeAsync(3250);
    expect(api.saveFrontendRecovery).toHaveBeenCalledTimes(4);
    const calls = vi.mocked(api.saveFrontendRecovery).mock.calls;
    const checkpoint = calls[calls.length - 1][2];
    expect(checkpoint.timings?.[0].pendingIdle).toEqual({ questionId: "question-1", ms: 3250 });
    expect(checkpoint.timings?.[0].totals.idle).toBe(0);
    expect(store.getState().piRpc.sessions.survivor.sessionTiming?.totals.idle).toBe(0);
  });
  it("isolates one failed attachment without losing a successful survivor", async () => {
    const { api, store, recovery } = await start(false, [
      { sessionId: "survivor", cockpitSessionId: 24, context: null },
      { sessionId: "failed", cockpitSessionId: 25, context: null },
    ]);
    vi.mocked(api.attachFrontendRecovery).mockImplementation(async (_lease, id) => {
      if (id === "failed") throw new Error("snapshot failed");
      return attachment;
    });
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await expect(recovery.sessionRecovery("failed")!(() => true)).rejects.toThrow(
      "snapshot failed",
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().piRpc.sessions.survivor.isRestoringSession).toBe(false);
    expect(store.getState().piRpc.sessions.survivor.activeQuestion?.id).toBe("question-1");
    expect(store.getState().piRpc.sessions.failed.isRestoringSession).toBe(true);
    expect(
      store
        .getState()
        .uiPrefs.notifications.some((notice) => notice.message.includes("Some live sessions")),
    ).toBe(true);
  });

  it("rejects the first A attachment even after an A-to-B-to-A workspace transition", async () => {
    const { api, store, recovery, workspaceSlice } = await start();
    let finish!: (value: RecoveryAttachment) => void;
    vi.mocked(api.attachFrontendRecovery).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const old = recovery.sessionRecovery("survivor")!(() => true);
    const rejection = expect(old).rejects.toThrow("Obsolete frontend attachment");
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({ root: "/other", epics: [], repos: [] }),
    );
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({ root: "/fixture", epics: [], repos: [] }),
    );
    await vi.advanceTimersByTimeAsync(0);
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    finish(attachment);
    await rejection;
    expect(store.getState().piRpc.sessions.survivor.activeQuestion?.id).toBe("question-1");
    expect(
      store
        .getState()
        .piRpc.sessions.survivor.activityLog.filter(
          (item) => item.type === "text" && item.delta === "Before reset",
        ),
    ).toHaveLength(1);
  });

  it("keeps Tasks after a newer explicit task-open gesture while attachment is pending", async () => {
    const { store, recovery } = await start();
    const { selectionSlice } = await import("../features/workspace/state/selectionSlice");
    bootstrap.checkpoint!.sidebarView = "project";
    store.dispatch(
      selectionSlice.actions.taskOpened({ epicId: "E0001", taskPath: "/fixture/new-task" }),
    );
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().selection.taskPath).toBe("/fixture/new-task");
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
    delete bootstrap.checkpoint!.sidebarView;
  });

  it("protects newer tab gestures even when they return to the default value", async () => {
    const { api, store, recovery } = await start(false, undefined, {
      ...bootstrap.checkpoint!,
      sidebarView: "project",
      filesSubtab: "sources",
      cockpitPanel: "brief",
    });
    const { uiPrefsSlice } = await import("../store/slices/uiPrefsSlice");
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("diff"));
    store.dispatch(uiPrefsSlice.actions.sidebarViewChanged("tasks"));
    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("trace"));
    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("session"));
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().uiPrefs.sidebarView).toBe("tasks");
    expect(store.getState().uiPrefs.filesSubtab).toBe("workspace");
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
    await vi.advanceTimersByTimeAsync(250);
    expect(api.saveFrontendRecovery).toHaveBeenLastCalledWith(
      bootstrap.lease,
      expect.any(Number),
      expect.objectContaining({ sidebarView: "tasks", cockpitPanel: "session" }),
    );
  });

  it("does not assign a lost session's Brief panel to any other session", async () => {
    const { store, recovery } = await start(false, undefined, {
      ...bootstrap.checkpoint!,
      sessionId: "lost",
      cockpitPanel: "brief",
    });
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().harness.liveCockpitSessionId).toBeNull();
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
    expect(store.getState().uiPrefs.epicBriefPanelOwner).toBeUndefined();
  });

  it("does not save Brief as active when it belongs to a different session", async () => {
    const { api, store, recovery } = await start();
    const { uiPrefsSlice } = await import("../store/slices/uiPrefsSlice");
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await vi.advanceTimersByTimeAsync(0);
    store.dispatch(
      uiPrefsSlice.actions.cockpitRailPanelSet({ panel: "brief", rpcSessionId: "other" }),
    );
    await vi.advanceTimersByTimeAsync(250);
    expect(api.saveFrontendRecovery).toHaveBeenLastCalledWith(
      bootstrap.lease,
      expect.any(Number),
      expect.objectContaining({ sessionId: "survivor", cockpitPanel: "session" }),
    );
  });

  it("does not replace a newer explicit surface gesture even if the surface value stays the same", async () => {
    const { store, recovery } = await start();
    recovery.noteRecoverySurfaceIntent();
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().tabs.activeTabId).toBeNull();
  });

  it("expires an attachment without publishing a late snapshot or starting a replacement", async () => {
    const { api, store, recovery } = await start();
    let finish!: (value: RecoveryAttachment) => void;
    vi.mocked(api.attachFrontendRecovery).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = recovery.sessionRecovery("survivor")!(() => true);
    const rejection = expect(pending).rejects.toThrow("Obsolete frontend attachment");
    await vi.advanceTimersByTimeAsync(15_001);
    finish(attachment);
    await rejection;
    expect(store.getState().piRpc.sessions.survivor.activeQuestion).toBeNull();
    expect(store.getState().piRpc.sessions.survivor.isRestoringSession).toBe(true);
    expect(api.attachFrontendRecovery).toHaveBeenCalledOnce();
  });

  it("rejects a late snapshot after its cockpit registration is closed", async () => {
    const { api, store, recovery } = await start();
    const { harnessSlice } = await import("../store/slices/harnessSlice");
    let finish!: (value: RecoveryAttachment) => void;
    vi.mocked(api.attachFrontendRecovery).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = recovery.sessionRecovery("survivor")!(() => true);
    store.dispatch(harnessSlice.actions.piRpcSessionUnregistered(24));
    finish(attachment);
    await expect(pending).rejects.toThrow("Obsolete frontend attachment");
    expect(store.getState().piRpc.sessions.survivor.activeQuestion).toBeNull();
    expect(store.getState().harness.piRpcSessionIdByCockpitId[24]).toBeUndefined();
  });

  it("uses current native settlement instead of stale running metadata from the earlier state read", async () => {
    const { api, store, recovery } = await start();
    vi.mocked(api.attachFrontendRecovery).mockResolvedValueOnce({
      ...attachment,
      running: false,
      question: null,
      partial: null,
    });
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().piRpc.sessions.survivor.isRunning).toBe(false);
    expect(store.getState().piRpc.sessions.survivor.status).toBe("idle");
  });

  it("reattaches exact identities and current question without spawn, prompt, answer or configuration", async () => {
    const { api, store, recovery } = await start();
    expect(store.getState().harness.piRpcSessionIdByCockpitId[24]).toBe("survivor");
    const prepare = recovery.sessionRecovery("survivor");
    expect(prepare).toBeTypeOf("function");
    const seed = await prepare!(() => true);
    expect(seed.running).toBe(true);
    expect(seed.questionPending).toBe(true);
    seed.release();
    await vi.advanceTimersByTimeAsync(0);
    const state = store.getState();
    expect(state.piRpc.sessions.survivor.activeQuestion?.id).toBe("question-1");
    expect(state.piRpc.sessions.survivor.isRestoringSession).toBe(false);
    expect(
      state.piRpc.sessions.survivor.activityLog.some(
        (item) => item.type === "text" && item.delta === "Before reset",
      ),
    ).toBe(true);
    expect(state.harness.piRpcSessionLabelByCockpitId[24]).toBe("Same worker");
    expect(state.selection.epicId).toBe("E0001");
    expect(state.recents.entries).toEqual(bootstrap.checkpoint?.recents);
    expect(state.tabs.order).toEqual([]);
    expect(state.tabs.activeTabId).toBe("editor:empty");
    const { invoke } = await import("@tauri-apps/api/core");
    expect(
      vi
        .mocked(invoke)
        .mock.calls.map(([command]) => command)
        .filter((command) => command !== "append_state_log_line"),
    ).toEqual([]);
    expect(api.attachFrontendRecovery).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(250);
    expect(api.saveFrontendRecovery).toHaveBeenCalledOnce();
  });

  it("keeps saving newer revisions without repeating a dismissed save warning", async () => {
    const { api, store } = await start(true);
    const { uiPrefsSlice } = await import("../store/slices/uiPrefsSlice");
    vi.mocked(api.saveFrontendRecovery)
      .mockRejectedValueOnce(new Error("first write refused"))
      .mockRejectedValueOnce(new Error("second write refused"));
    const warnings = () => store.getState().uiPrefs.notifications;

    await vi.advanceTimersByTimeAsync(250);
    expect(warnings()).toEqual([
      expect.objectContaining({
        type: "warning",
        message: expect.stringContaining("checkpoint could not be saved"),
      }),
    ]);
    store.dispatch(uiPrefsSlice.actions.notificationDismiss(warnings()[0].id));

    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("general"));
    await vi.advanceTimersByTimeAsync(250);
    expect(api.saveFrontendRecovery).toHaveBeenLastCalledWith(
      bootstrap.lease,
      2,
      expect.objectContaining({ cockpitPanel: "general" }),
    );
    expect(warnings()).toEqual([]);

    store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("trace"));
    await vi.advanceTimersByTimeAsync(250);
    expect(api.saveFrontendRecovery).toHaveBeenLastCalledWith(
      bootstrap.lease,
      3,
      expect.objectContaining({ cockpitPanel: "trace" }),
    );
    expect(warnings()).toEqual([]);
  });

  it("ignores a stale save rejection and allows the new workspace's own warning", async () => {
    const { api, store, workspaceSlice } = await start(true);
    let rejectOld!: (error: Error) => void;
    vi.mocked(api.saveFrontendRecovery).mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectOld = reject;
      }),
    );
    await vi.advanceTimersByTimeAsync(250);

    const otherLease = { document: bootstrap.lease.document, workspaceEpoch: 2 };
    vi.mocked(api.beginFrontendRecovery).mockResolvedValue({
      ...bootstrap,
      workspaceRoot: "/other",
      lease: otherLease,
      checkpoint: null,
    });
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({ root: "/other", epics: [], repos: [] }),
    );
    rejectOld(new Error("obsolete lease"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().uiPrefs.notifications).toEqual([]);

    vi.mocked(api.saveFrontendRecovery).mockRejectedValueOnce(
      new Error("new workspace write refused"),
    );
    await vi.advanceTimersByTimeAsync(250);
    expect(api.saveFrontendRecovery).toHaveBeenLastCalledWith(otherLease, 1, expect.anything());
    expect(store.getState().uiPrefs.notifications).toHaveLength(1);
  });

  it("keeps a cold native start blank and never reopens recent files", async () => {
    const { api, store } = await start(true);
    expect(store.getState().harness.piRpcSessionIds).toEqual([]);
    expect(store.getState().selection.epicId).toBeNull();
    expect(store.getState().tabs.order).toEqual([]);
    expect(store.getState().recents.entries).toEqual([]);
    expect(api.attachFrontendRecovery).not.toHaveBeenCalled();
    const { invoke } = await import("@tauri-apps/api/core");
    expect(
      vi
        .mocked(invoke)
        .mock.calls.map(([command]) => command)
        .filter((command) => command !== "append_state_log_line"),
    ).toEqual([]);
  });

  it("does not overwrite a newer user selection while attaching", async () => {
    const { store, recovery } = await start();
    const { selectionSlice } = await import("../features/workspace/state/selectionSlice");
    store.dispatch(selectionSlice.actions.epicSelected("new-user-choice"));
    (await recovery.sessionRecovery("survivor")!(() => true)).release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().selection.epicId).toBe("new-user-choice");
    expect(store.getState().tabs.activeTabId).toBeNull();
  });

  it("rejects a late attachment after the selected workspace changes", async () => {
    const { api, store, recovery, workspaceSlice } = await start();
    let resolve!: (value: RecoveryAttachment) => void;
    vi.mocked(api.attachFrontendRecovery).mockReturnValue(
      new Promise((yes) => {
        resolve = yes;
      }),
    );
    const preparing = recovery.sessionRecovery("survivor")!(() => true);
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded({ root: "/other", epics: [], repos: [] }),
    );
    resolve(attachment);
    await expect(preparing).rejects.toThrow("Obsolete frontend attachment");
    expect(store.getState().piRpc.sessions.survivor).toBeUndefined();
    expect(store.getState().recents.entries).toEqual([]);
  });
});
