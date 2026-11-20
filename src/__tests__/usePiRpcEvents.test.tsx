import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider, useSelector } from "react-redux";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { selectPiSessionStatusSnapshotForSession } from "../features/session-interaction/state/piRpcSelectors";
import { autoSyncFixture } from "./factories/workspaceAutoSync";
import type { AppDispatch, RootState } from "../store/store";

const syncReducers = {
  git: gitSlice.reducer,
  workspace: () => ({ summary: { root: "/ws", epics: [], repos: [] } }),
  uiPrefs: () => ({ workspaceAutoSync: autoSyncFixture() }),
};
function makeDispatch() {
  const state = {
    workspace: syncReducers.workspace(),
    uiPrefs: syncReducers.uiPrefs(),
    git: gitSlice.getInitialState(),
  } as unknown as RootState;
  const dispatch = vi.fn((action: any): unknown =>
    typeof action === "function" ? action(dispatch as AppDispatch, () => state) : action,
  );
  return dispatch;
}
import { SessionIndicatorSet } from "../features/session-interaction/ui/SessionIndicatorSet";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  piRpcSlice,
  sessionConnecting,
  sessionUsageReceived,
  sessionCompactionCountReceived,
  sessionUserMessageCountReceived,
  sessionStatusSnapshotUpdated,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  sessionDiagnostic,
  activityLoaded,
  statusReceived,
  textReceived,
  thinkingReceived,
  thinkingEnded,
  compactionStarted,
  compactionEnded,
  messageFinalized,
  turnIdle,
  turnRunning,
  toolCallUpdate,
  toolOutputUpdated,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
} from "../features/session-interaction/state/piRpcSlice";
import {
  agentBusy,
  agentIdle,
  fileEditing,
  harnessSessionEnded,
  harnessSlice,
} from "../store/slices/harnessSlice";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { gitSlice, gitSyncDiagnosticSet } from "../features/git/state/gitSlice";
import { usePiRpcEvents, type PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import { diffPayloadIdentity } from "../shared/diffRecords";
import type { PiRpcDiffPayload } from "../types/piRpcDiff";

const {
  handlers,
  unlisten,
  mockProcessGuidedTaskCreationEvidence,
  mockProcessPiRpcFileEdited,
  mockFlushPendingGitSync,
  mockSyncOnStart,
} = vi.hoisted(() => ({
  handlers: {} as Record<string, ((payload: any) => void) | undefined>,
  unlisten: vi.fn(),
  mockSyncOnStart: vi.fn(() => Promise.resolve("Workspace already up to date.")),
  mockFlushPendingGitSync: vi.fn((payload) => ({
    type: "git/flushPendingGitSync",
    payload,
  })),
  mockProcessGuidedTaskCreationEvidence: vi.fn((payload) => ({
    type: "harness/processGuidedTaskCreationEvidence",
    payload,
  })),
  mockProcessPiRpcFileEdited: vi.fn((payload) => ({
    type: "harness/processPiRpcFileEdited",
    payload,
  })),
}));

vi.mock("../services/piRpcEvents", () => {
  const subscribe = (name: string) =>
    vi.fn(async (cb: (payload: any) => void) => {
      handlers[name] = cb;
      return unlisten;
    });

  return {
    onPiRpcStatus: subscribe("status"),
    onPiRpcText: subscribe("text"),
    onPiRpcThinking: subscribe("thinking"),
    onPiRpcThinkingEnd: subscribe("thinkingEnd"),
    onPiRpcMessageEnd: subscribe("messageEnd"),
    onPiRpcToolUse: subscribe("toolUse"),
    onPiRpcToolResult: subscribe("toolResult"),
    onPiRpcFileEditing: subscribe("fileEditing"),
    onPiRpcFileEdited: subscribe("fileEdited"),
    onPiRpcQuestion: subscribe("question"),
    onPiRpcDone: subscribe("done"),
    onPiRpcAgentStart: subscribe("agentStart"),
    onPiRpcAgentEnd: subscribe("agentEnd"),
    onPiRpcToolOutputUpdate: subscribe("toolOutputUpdate"),
    onPiRpcQueueUpdate: subscribe("queueUpdate"),
    onPiRpcProgress: subscribe("progress"),
    onPiRpcCompactionStart: subscribe("compactionStart"),
    onPiRpcCompactionEnd: subscribe("compactionEnd"),
    onPiRpcResponse: subscribe("response"),
    onPiRpcError: subscribe("error"),
    onPiRpcToolCallUpdate: subscribe("toolCallUpdate"),
    onPiRpcWorkspaceCommands: subscribe("workspaceCommands"),
    onPublicationAvailable: subscribe("publicationAvailable"),
  };
});

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcSessionSnapshot: vi.fn(() => 0),
  refreshPiRpcSettings: vi.fn(),
  refreshPiRpcStats: vi.fn(),
  probePiRpcState: vi.fn(() => ({ requestId: "quiet-probe", sent: Promise.resolve() })),
}));

vi.mock("../store/thunks/harnessThunks", () => ({
  processGuidedTaskCreationEvidence: (payload: unknown) =>
    mockProcessGuidedTaskCreationEvidence(payload),
  processPiRpcFileEdited: (payload: unknown) => mockProcessPiRpcFileEdited(payload),
}));

vi.mock("../features/git/state/gitThunks", () => ({
  flushPendingGitSync: (payload: unknown) => mockFlushPendingGitSync(payload),
  loadAllGitStatus: (payload: unknown) => ({ type: "git/loadAllStatus", payload }),
}));

vi.mock("../services/git", () => ({
  syncWorkspaceOnPiStart: () => mockSyncOnStart(),
}));

import {
  refreshPiRpcCommands,
  refreshPiRpcSessionSnapshot,
  refreshPiRpcSettings,
  refreshPiRpcStats,
  probePiRpcState,
} from "../services/piRpcRefresh";
import { onPiRpcResponse, onPiRpcStatus } from "../services/piRpcEvents";

function makeSetters(): PiRpcEventSetters {
  return {
    setCurrentModel: vi.fn(),
    setCurrentThinkingLevel: vi.fn(),
    setContextPct: vi.fn(),
    setSessionCost: vi.fn(),
    setSessionUsage: vi.fn(),
    setSessionCompactionCount: vi.fn(),
    setSessionUserMessageCount: vi.fn(),
    setTurnCount: vi.fn(),
    setAvailableModels: vi.fn(),
    setAllCommands: vi.fn(),
    setResumeSessions: vi.fn(),
    setInputText: vi.fn(),
    setSettingsData: vi.fn(),
    setTreeEntries: vi.fn(),
    setIsCompacting: vi.fn(),
    setCompactionLabel: vi.fn(),
    setConfirmedSessionName: vi.fn(),
    prepareSessionNameChange: vi.fn(),
    inputRef: { current: { focus: vi.fn() } as unknown as HTMLTextAreaElement },
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

const pendingPromptRef = { current: null as string | null };

describe("usePiRpcEvents", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    pendingPromptRef.current = null;
    vi.clearAllMocks();
    vi.mocked(probePiRpcState)
      .mockReset()
      .mockImplementation(() => ({ requestId: "quiet-probe", sent: Promise.resolve() }));
    Object.keys(handlers).forEach((key) => delete handlers[key]);
    mockSyncOnStart.mockResolvedValue("Workspace already up to date.");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("projects raw saved user snapshots through the real workflow without optimistic counting or foreign replies", async () => {
    const store = configureStore({
      reducer: { ...syncReducers, piRpc: piRpcSlice.reducer, harness: harnessSlice.reducer },
    });
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(sessionConnected("sid-1"));
    const setters = makeSetters();
    setters.setSessionUserMessageCount = (sessionUserMessageCount, sessionPath) => {
      store.dispatch(
        sessionUserMessageCountReceived({
          sessionId: "sid-1",
          sessionUserMessageCount,
          sessionPath,
        }),
      );
    };
    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, setters),
    );
    await flush();
    const identity = { sessionId: "plain-pi", sessionFile: "/saved" };
    const respond = (command: string, data: unknown, success = true) =>
      act(() => handlers.response?.({ sessionId: "sid-1", command, success, data }));
    const count = () => store.getState().piRpc.sessions["sid-1"].sessionUserMessageCount;
    const stats = (sessionUserMessageCount: unknown) =>
      respond("get_session_stats", { ...identity, sessionUserMessageCount });
    stats(99);
    expect(count()).toBeNull();
    respond("get_state", identity);
    for (const total of [0, 1, 2, 3]) {
      stats(total);
      stats(total);
      expect(count()).toBe(total); // Raw U stays raw through event/state/selector.
    }
    respond("get_session_stats", {
      sessionId: "foreign",
      sessionFile: "/other",
      sessionUserMessageCount: 99,
    });
    expect(count()).toBe(3);
    act(() => handlers.agentStart?.({ sessionId: "sid-1" }));
    act(() => handlers.compactionEnd?.({ sessionId: "sid-1", reason: "manual" }));
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
    expect(count()).toBe(3);
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    for (const invalid of [undefined, "3", -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      stats(invalid);
      expect(count()).toBeNull();
    }
    stats(3);
    respond(
      "get_session_stats",
      {
        sessionId: "foreign",
        sessionFile: "/other",
        sessionUserMessageCount: 99,
      },
      false,
    );
    expect(count()).toBe(3); // A known foreign failure cannot clear the current snapshot.
    respond("get_session_stats", null, false);
    expect(count()).toBeNull();
    stats(3);
    respond("get_state", { sessionId: "new", sessionFile: "/new" });
    stats(99);
    expect(count()).toBeNull();
    respond("get_session_stats", {
      sessionId: "new",
      sessionFile: "/new",
      sessionUserMessageCount: 2,
    });
    expect(count()).toBe(2);
    respond("new_session", {});
    expect(count()).toBeNull();
    const retained = handlers.response;
    unmount();
    act(() =>
      retained?.({
        sessionId: "sid-1",
        command: "get_session_stats",
        success: true,
        data: { sessionId: "new", sessionFile: "/new", sessionUserMessageCount: 99 },
      }),
    );
    expect(count()).toBeNull();
  });

  it("refreshes saved totals after successful manual/automatic compaction without incrementing or settling", async () => {
    const store = configureStore({
      reducer: { ...syncReducers, piRpc: piRpcSlice.reducer, harness: harnessSlice.reducer },
    });
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(sessionConnected("sid-1"));
    const setters = makeSetters();
    setters.setSessionCompactionCount = (sessionCompactionCount, sessionPath) => {
      store.dispatch(
        sessionCompactionCountReceived({ sessionId: "sid-1", sessionCompactionCount, sessionPath }),
      );
    };
    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, setters),
    );
    await flush();
    const identity = { sessionId: "saved", sessionFile: "/saved" };
    let readSequence = 0;
    const respond = (command: string, data: unknown) =>
      act(() =>
        handlers.response?.({
          sessionId: "sid-1",
          command,
          success: true,
          data,
          responseId: `context-usage-${++readSequence}`,
        }),
      );
    const count = () => store.getState().piRpc.sessions["sid-1"].sessionCompactionCount;
    respond("get_session_stats", { ...identity, sessionCompactionCount: 12 });
    expect(count()).toBeNull(); // Stats cannot establish identity.
    respond("get_state", identity);
    respond("get_session_stats", { ...identity, tokens: "invalid", sessionCompactionCount: 1 });
    expect(count()).toBe(1); // Count validity is independent of token validity.
    act(() => handlers.agentStart?.({ sessionId: "sid-1" }));
    for (const reason of ["manual", "overflow"]) {
      vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
      act(() => {
        handlers.compactionStart?.({ sessionId: "sid-1", reason });
        handlers.compactionEnd?.({
          sessionId: "sid-1",
          reason,
          result: { summary: "fixture" },
          willRetry: true,
        });
        handlers.compactionEnd?.({
          sessionId: "sid-1",
          reason,
          result: { summary: "fixture" },
          willRetry: true,
        });
      });
      expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
      expect(count()).toBe(1);
      expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    }
    respond("get_session_stats", { ...identity, sessionCompactionCount: 2 });
    respond("get_session_stats", { ...identity, sessionCompactionCount: 2 });
    expect(count()).toBe(2);
    respond("get_session_stats", {
      sessionId: "foreign",
      sessionFile: "/foreign",
      sessionCompactionCount: 99,
    });
    expect(count()).toBe(2);
    for (const failure of [{ aborted: true, willRetry: true }, { errorMessage: "Failed" }]) {
      vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
      act(() => {
        handlers.compactionStart?.({ sessionId: "sid-1", reason: "overflow" });
        handlers.compactionEnd?.({ sessionId: "sid-1", reason: "overflow", ...failure });
      });
      expect(refreshPiRpcSessionSnapshot).not.toHaveBeenCalled();
      expect(count()).toBe(2);
    }
    respond("get_session_stats", { ...identity }); // Legacy response clears availability.
    expect(count()).toBeNull();
    respond("get_session_stats", { ...identity, sessionCompactionCount: 2 });
    act(() =>
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_session_stats",
        success: false,
        error: "Unavailable",
      }),
    );
    expect(count()).toBeNull();
    respond("get_session_stats", { ...identity, sessionCompactionCount: 2 });
    respond("get_state", { sessionId: "new", sessionFile: "/new" });
    expect(count()).toBeNull();
    respond("get_session_stats", { ...identity, sessionCompactionCount: 2 });
    expect(count()).toBeNull();
    respond("get_session_stats", {
      sessionId: "new",
      sessionFile: "/new",
      sessionCompactionCount: 0,
    });
    expect(count()).toBe(0);
    const retained = handlers.response;
    unmount();
    act(() =>
      retained?.({
        sessionId: "sid-1",
        command: "get_session_stats",
        data: { sessionId: "new", sessionFile: "/new", sessionCompactionCount: 99 },
      }),
    );
    expect(count()).toBe(0);
  });

  it("adapts authoritative cache totals into isolated Redux facts without navigation or liveness changes", async () => {
    const store = configureStore({
      reducer: {
        ...syncReducers,
        piRpc: piRpcSlice.reducer,
        harness: harnessSlice.reducer,
        selection: selectionSlice.reducer,
        tabs: tabsSlice.reducer,
      },
    });
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(sessionConnected("sid-1"));
    const setters = makeSetters();
    setters.setSessionUsage = (sessionUsage, sessionPath) => {
      store.dispatch(sessionUsageReceived({ sessionId: "sid-1", sessionUsage, sessionPath }));
    };
    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, setters),
    );
    await flush();
    const before = store.getState();
    const respond = (command: string, data: unknown) =>
      act(() => handlers.response?.({ sessionId: "sid-1", command, success: true, data }));
    const identity = { sessionId: "saved", sessionFile: "/saved" };
    const tokens = { input: 100, cacheRead: 300, cacheWrite: 100, output: 99999 };
    respond("get_state", identity);
    respond("get_session_stats", { ...identity, tokens });
    expect(store.getState().piRpc.sessions["sid-1"].sessionUsage).toEqual({
      input: 100,
      cacheRead: 300,
      cacheWrite: 100,
    });
    respond("get_session_stats", { ...identity, tokens });
    expect(store.getState().piRpc.sessions["sid-1"].sessionUsage?.cacheRead).toBe(300);
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().tabs).toEqual(before.tabs);
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(false);
    expect(store.getState().harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
    const retained = handlers.response;
    unmount();
    act(() =>
      retained?.({
        sessionId: "sid-1",
        command: "get_session_stats",
        success: true,
        data: { ...identity, tokens: { ...tokens, cacheRead: 0 } },
      }),
    );
    expect(store.getState().piRpc.sessions["sid-1"].sessionUsage?.cacheRead).toBe(300);
  });

  it("renders successive native-contract stats with Cost before settlement and preserves identity barriers", async () => {
    const store = configureStore({
      reducer: {
        ...syncReducers,
        piRpc: piRpcSlice.reducer,
        harness: harnessSlice.reducer,
        selection: selectionSlice.reducer,
        tabs: tabsSlice.reducer,
      },
    });
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(sessionConnected("sid-1"));
    const setters = makeSetters();
    // Same data-only production panel callbacks; no usage facts injected by the story.
    setters.setSessionUsage = (sessionUsage, sessionPath) =>
      void store.dispatch(sessionUsageReceived({ sessionId: "sid-1", sessionUsage, sessionPath }));
    setters.setSessionCost = (sessionCost) =>
      void store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "sid-1", sessionCost }));
    const subscription = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, setters),
    );
    await flush();
    function Indicators() {
      const snapshot = useSelector((state: RootState) =>
        selectPiSessionStatusSnapshotForSession(state, "sid-1"),
      );
      return <CockpitCallStatistics cost={snapshot.sessionCost} usage={snapshot.sessionUsage} />;
    }
    const view = render(
      <Provider stabilityCheck="always" store={store}>
        <Indicators />
      </Provider>,
    );
    const value = (label: string) =>
      view.getByText(label).parentElement?.querySelector("dd")?.textContent;
    const respond = (command: string, data: unknown, sessionId = "sid-1") =>
      act(() =>
        handlers.response?.({ sessionId, command, success: true, responseId: "stats", data }),
      );
    const state = (id: string, path: string | null) =>
      respond("get_state", { sessionId: id, sessionFile: path });
    const stats = (id: string, path: string | null, cacheRead: number, cost: number) =>
      respond("get_session_stats", {
        sessionId: id,
        sessionFile: path,
        cost,
        tokens: { input: 100, cacheRead, cacheWrite: 100, output: 99999, total: 99999 },
      });
    const before = store.getState();
    // Stats arriving before the initial state cannot establish a foreign identity.
    stats("pi-A", null, 300, 0.01);
    expect(value("Cache hit")).toBe("—");
    state("pi-A", null);
    act(() => handlers.agentStart?.({ sessionId: "sid-1" }));
    for (const [cacheRead, cost, percentage] of [
      [300, 0.03, "60.0%"],
      [800, 0.06, "80.0%"],
    ] as const) {
      act(() =>
        handlers.messageEnd?.({
          sessionId: "sid-1",
          message: { role: "assistant", content: [{ type: "text", text: "Step" }] },
        }),
      );
      expect(refreshPiRpcStats).toHaveBeenLastCalledWith("sid-1");
      stats("pi-A", null, cacheRead, cost);
      expect(value("Cache hit")).toBe(percentage);
      expect(value("Cost")).toBe(`$${cost.toFixed(2)}`);
      expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
      stats("pi-A", null, cacheRead, cost);
      expect(store.getState().piRpc.sessions["sid-1"].sessionUsage?.cacheRead).toBe(cacheRead);
    }
    state("pi-A", "/A.jsonl"); // First saved path clears prior ephemeral availability.
    expect(value("Cache hit")).toBe("—");
    stats("pi-A", "/A.jsonl", 800, 0.06);
    expect(value("Cache hit")).toBe("80.0%");
    act(() => handlers.done?.({ sessionId: "sid-1" }));
    stats("pi-A", "/A.jsonl", 1800, 0.09);
    expect(value("Cache hit")).toBe("90.0%");
    expect(value("Cost")).toBe("$0.09");
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(false);
    stats("foreign-pi", "/foreign", 0, 1);
    expect(value("Cache hit")).toBe("90.0%");
    respond(
      "get_session_stats",
      { tokens: { input: 100, cacheRead: 0, cacheWrite: 100 } },
      "other-rpc",
    );
    expect(value("Cache hit")).toBe("90.0%");
    act(() => store.dispatch(sessionRestorationStarted("sid-1")));
    respond("switch_session", {});
    stats("pi-A", "/A.jsonl", 0, 0);
    state("pi-B", "/B.jsonl");
    stats("pi-B", "/B.jsonl", 300, 0.03);
    expect(value("Cache hit")).toBe("—"); // Restoration barrier is not weakened.
    act(() => store.dispatch(sessionRestorationCompleted("sid-1")));
    stats("pi-B", "/B.jsonl", 0, 0.02);
    expect(value("Cache hit")).toBe("0.0%");
    stats("pi-A", "/A.jsonl", 1800, 0.09);
    expect(value("Cache hit")).toBe("0.0%");
    respond("get_session_stats", {
      sessionId: "pi-B",
      sessionFile: "/B.jsonl",
      tokens: { input: 1 },
    });
    expect(value("Cache hit")).toBe("—");
    act(() => handlers.status?.({ sessionId: "sid-1", status: "disconnected" }));
    stats("pi-B", "/B.jsonl", 300, 0.03);
    expect(value("Cache hit")).toBe("—");
    act(() => handlers.status?.({ sessionId: "sid-1", status: "connected" }));
    stats("pi-B", "/B.jsonl", 300, 0.03);
    expect(value("Cache hit")).toBe("—");
    state("pi-B", "/B.jsonl");
    stats("pi-B", "/B.jsonl", 300, 0.03);
    expect(value("Cache hit")).toBe("60.0%");
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().tabs).toEqual(before.tabs);
    expect(store.getState().harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
    const retained = handlers.response;
    subscription.unmount();
    act(() =>
      retained?.({
        sessionId: "sid-1",
        command: "get_session_stats",
        success: true,
        data: {
          sessionId: "pi-B",
          sessionFile: "/B.jsonl",
          tokens: { input: 100, cacheRead: 0, cacheWrite: 100 },
        },
      }),
    );
    expect(value("Cache hit")).toBe("60.0%");
    view.unmount();
  });

  it("retains rendered context across refresh order, wait/tool/idle and rejects foreign or disconnected replies", async () => {
    const store = configureStore({
      reducer: {
        ...syncReducers,
        piRpc: piRpcSlice.reducer,
        harness: harnessSlice.reducer,
        selection: selectionSlice.reducer,
        tabs: tabsSlice.reducer,
      },
    });
    for (const sessionId of ["sid-1", "sid-2"]) {
      store.dispatch(sessionConnecting(sessionId));
      store.dispatch(sessionConnected(sessionId));
    }
    store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "sid-2", contextPct: 73 }));
    const setters = makeSetters();
    setters.setContextPct = (contextPct) =>
      void store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "sid-1", contextPct }));
    setters.setCurrentModel = (currentModel, contextWindow) =>
      void store.dispatch(
        sessionStatusSnapshotUpdated({ sessionId: "sid-1", currentModel, contextWindow }),
      );
    const subscription = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, setters),
    );
    await flush();
    function Indicators({ sessionId }: { sessionId: string }) {
      const snapshot = useSelector((state: RootState) =>
        selectPiSessionStatusSnapshotForSession(state, sessionId),
      );
      return <SessionIndicatorSet {...snapshot} elapsed={null} variant="status-bar" />;
    }
    const view = render(
      <Provider stabilityCheck="always" store={store}>
        <Indicators sessionId="sid-1" />
      </Provider>,
    );
    const before = store.getState();
    const identity = { sessionId: "pi-A", sessionFile: "/A.jsonl" };
    const model = { provider: "p", id: "A", contextWindow: 500000 };
    const respond = (
      command: string,
      data: unknown,
      success = true,
      sessionId = "sid-1",
      responseId?: string,
    ) => act(() => handlers.response?.({ sessionId, command, data, success, responseId }));
    const check = (percent: number) => {
      const bar = view.getByRole("progressbar", { name: "Context used" });
      expect(bar).toHaveAttribute("title", `Context used: ${percent}%`);
      expect(bar).toHaveAttribute("aria-valuenow", String(percent));
      expect(bar.querySelector(".pi-context-fill")).toHaveStyle({ width: `${percent}%` });
    };
    respond("get_state", { ...identity, model });
    for (const phase of ["wait", "tool", "idle"]) {
      if (phase === "wait") act(() => handlers.agentStart?.({ sessionId: "sid-1" }));
      if (phase === "tool")
        act(() =>
          handlers.toolUse?.({ sessionId: "sid-1", toolId: "tool", name: "bash", input: {} }),
        );
      if (phase === "idle") act(() => handlers.done?.({ sessionId: "sid-1" }));
      // Valid stats then unavailable state; valid state then unavailable stats.
      respond("get_session_stats", { ...identity, contextUsage: { percent: 42 } });
      respond("get_state", { ...identity, model });
      check(42);
      respond("get_state", { ...identity, model, tokensUsed: 17, contextWindow: 100 });
      respond("get_session_stats", { ...identity, contextUsage: null });
      check(17);
      for (const command of ["get_state", "get_session_stats"]) {
        respond(command, undefined, false);
        check(17);
      }
    }
    expect(view.getByText("500K")).toBeDefined();
    respond("get_session_stats", { ...identity, contextUsage: { percent: 0 } });
    check(0);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 42 } });
    respond("get_session_stats", {
      sessionId: "foreign",
      sessionFile: "/foreign",
      contextUsage: { percent: 99 },
    });
    respond("get_session_stats", { contextUsage: { percent: 99 } }, true, "sid-2");
    check(42);
    view.rerender(
      <Provider stabilityCheck="always" store={store}>
        <Indicators sessionId="sid-2" />
      </Provider>,
    );
    check(73);
    view.rerender(
      <Provider stabilityCheck="always" store={store}>
        <Indicators sessionId="sid-1" />
      </Provider>,
    );
    check(42);
    respond("get_state", { sessionId: "pi-B", sessionFile: "/B.jsonl", model });
    check(0);
    respond("get_session_stats", {
      sessionId: "pi-B",
      sessionFile: "/B.jsonl",
      contextUsage: { percent: 31 },
    });
    check(31);
    act(() => {
      handlers.compactionStart?.({ sessionId: "sid-1", reason: "manual", recoverySequence: 1 });
      handlers.compactionEnd?.({
        sessionId: "sid-1",
        reason: "manual",
        recoverySequence: 2,
        result: { summary: "accepted replacement" },
        aborted: false,
        willRetry: false,
      });
    });
    const unknown = () => {
      const bar = view.getByRole("progressbar", { name: "Context used" });
      expect(bar).not.toHaveAttribute("aria-valuenow");
      expect(bar.querySelector(".pi-context-fill")).toBeNull();
      expect(bar).toHaveTextContent("? · 500K");
    };
    unknown();
    respond("get_state", { tokensUsed: 99, contextWindow: 100 });
    respond("get_session_stats", { contextUsage: { percent: 99 } });
    respond(
      "get_session_stats",
      { contextUsage: { percent: null } },
      true,
      "sid-1",
      "context-usage-1",
    );
    unknown();
    // Existing A/B selection and memoized status projection must not leak validity.
    view.rerender(
      <Provider stabilityCheck="always" store={store}>
        <Indicators sessionId="sid-2" />
      </Provider>,
    );
    check(73);
    view.rerender(
      <Provider stabilityCheck="always" store={store}>
        <Indicators sessionId="sid-1" />
      </Provider>,
    );
    unknown();
    respond(
      "get_session_stats",
      { contextUsage: { percent: 17 } },
      true,
      "sid-1",
      "context-usage-2",
    );
    check(17);
    respond(
      "get_session_stats",
      { contextUsage: { percent: 99 } },
      true,
      "sid-1",
      "context-usage-2",
    );
    check(17);
    // Stats may arrive before the same refresh's state: retain the newer usage,
    // but still accept independently fresh model/capacity/identity metadata.
    respond(
      "get_state",
      {
        sessionId: "pi-B",
        sessionFile: "/B.jsonl",
        model: { ...model, contextWindow: 750000 },
        tokensUsed: 99,
        contextWindow: 100,
      },
      true,
      "sid-1",
      "context-usage-1",
    );
    check(17);
    expect(view.getByText("750K")).toBeDefined();
    respond(
      "get_state",
      { sessionId: "old", sessionFile: "/old", model },
      true,
      "sid-1",
      "context-usage-1",
    );
    check(17);
    expect(view.getByText("750K")).toBeDefined();
    act(() => handlers.status?.({ sessionId: "sid-1", status: "disconnected" }));
    check(0);
    respond("get_session_stats", { contextUsage: { percent: 99 } });
    respond("get_state", { tokensUsed: 99, contextWindow: 100 });
    check(0);
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().tabs).toEqual(before.tabs);
    subscription.unmount();
    view.unmount();
  });

  it("publishes current-model capacity only from the originating live subscription", async () => {
    const store = configureStore({
      reducer: { ...syncReducers, piRpc: piRpcSlice.reducer, harness: harnessSlice.reducer },
    });
    store.dispatch(sessionConnecting("sid-1"));
    const setters = makeSetters();
    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, setters),
    );
    await flush();
    const response = (sessionId: string, contextWindow: number) => ({
      sessionId,
      command: "get_state",
      success: true,
      data: { model: { provider: "p", id: "A", contextWindow } },
    });
    act(() => handlers.response?.(response("foreign", 1000000)));
    expect(setters.setCurrentModel).not.toHaveBeenCalled();
    act(() => handlers.response?.(response("sid-1", 200000)));
    expect(setters.setCurrentModel).toHaveBeenLastCalledWith("p/A", 200000);
    const retained = handlers.response;
    unmount();
    act(() => retained?.(response("sid-1", 1000000)));
    expect(setters.setCurrentModel).toHaveBeenCalledTimes(1);
  });

  it("refreshes only originating thinking state without starting a turn and rejects foreign/disposed events", async () => {
    const store = configureStore({
      reducer: { ...syncReducers, piRpc: piRpcSlice.reducer, harness: harnessSlice.reducer },
    });
    store.dispatch(sessionConnecting("sid-1"));
    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, makeSetters()),
    );
    await flush();
    vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
    act(() =>
      handlers.progress?.({
        sessionId: "foreign",
        eventType: "thinking_level_changed",
        message: "changed",
      }),
    );
    expect(refreshPiRpcSessionSnapshot).not.toHaveBeenCalled();
    act(() =>
      handlers.progress?.({
        sessionId: "sid-1",
        eventType: "thinking_level_changed",
        message: "changed",
      }),
    );
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledExactlyOnceWith("sid-1");
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(false);
    unmount();
    vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
    act(() =>
      handlers.progress?.({
        sessionId: "sid-1",
        eventType: "thinking_level_changed",
        message: "changed",
      }),
    );
    expect(refreshPiRpcSessionSnapshot).not.toHaveBeenCalled();
  });

  it("accepts deferred work after settlement without reentrant start or duplicate git flush", async () => {
    const store = configureStore({
      reducer: { ...syncReducers, piRpc: piRpcSlice.reducer, harness: harnessSlice.reducer },
    });
    store.dispatch(sessionConnecting("sid-1"));
    renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, makeSetters()),
    );
    await flush();
    act(() => {
      handlers.agentStart?.({ sessionId: "sid-1" });
      handlers.text?.({ sessionId: "sid-1", delta: "First" });
      handlers.done?.({ sessionId: "sid-1" });
    });
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(false);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    await flush(); // Pi 0.87 defers work until all settled handlers finish.
    act(() => {
      handlers.agentStart?.({ sessionId: "sid-1" });
      handlers.text?.({ sessionId: "sid-1", delta: "Follow-up" });
      handlers.agentEnd?.({ sessionId: "sid-1" });
    });
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    act(() => {
      handlers.done?.({ sessionId: "sid-1" });
      handlers.done?.({ sessionId: "sid-1" });
    });
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(false);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(2);
  });

  it("protects connected stream → finalize → settle → switch/dispose state without navigation", async () => {
    const store = configureStore({
      reducer: {
        ...syncReducers,
        piRpc: piRpcSlice.reducer,
        harness: harnessSlice.reducer,
        selection: selectionSlice.reducer,
        tabs: tabsSlice.reducer,
      },
    });
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(sessionConnecting("sid-2"));
    const intent = {
      selection: store.getState().selection,
      tabs: store.getState().tabs,
      live: store.getState().harness.liveCockpitSessionId,
    };
    const setters = makeSetters();
    const { rerender, unmount } = renderHook(
      ({ sid }) => usePiRpcEvents(sid, null, pendingPromptRef, store.dispatch as never, setters),
      { initialProps: { sid: "sid-1" } },
    );
    await flush();
    const oldHandlers = { ...handlers };
    act(() => handlers.status?.({ sessionId: "sid-1", status: "connected" }));
    expect(store.getState().piRpc.sessions["sid-1"].sessionTiming?.phase).toBe("idle");
    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "Answer" });
      handlers.thinking?.({ sessionId: "sid-1", delta: "Reasoning" });
      handlers.messageEnd?.({
        sessionId: "sid-1",
        data: {
          id: "final-1",
          role: "assistant",
          content: [
            { type: "text", text: "Answer complete" },
            { type: "thinking", thinking: "Reasoning complete" },
          ],
        },
      });
      handlers.agentEnd?.({ sessionId: "sid-1" });
    });
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    act(() => {
      handlers.done?.({ sessionId: "sid-1" });
      handlers.done?.({ sessionId: "sid-1" });
      handlers.status?.({ sessionId: "sid-1", status: "idle" });
    });
    const settled = store.getState().piRpc.sessions["sid-1"];
    expect(settled.isRunning).toBe(false);
    expect(settled.sessionTiming?.phase).toBe("idle");
    expect(settled.activityLog.filter((e) => e.type === "text")).toEqual([
      expect.objectContaining({ type: "text", delta: "Answer complete" }),
    ]);
    expect(settled.activityLog.filter((e) => e.type === "thinking")).toEqual([
      expect.objectContaining({ type: "thinking", delta: "Reasoning complete" }),
    ]);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    rerender({ sid: "sid-2" });
    await flush();
    act(() => {
      oldHandlers.text?.({ sessionId: "sid-1", delta: "late" });
      handlers.messageEnd?.({ sessionId: "sid-1", data: { role: "assistant", content: [] } });
      handlers.text?.({ sessionId: "sid-2", delta: "Second" });
      handlers.done?.({ sessionId: "sid-2" });
    });
    expect(store.getState().piRpc.sessions["sid-1"]).toEqual(settled);
    unmount();
    const disposed = store.getState();
    act(() => handlers.done?.({ sessionId: "sid-2" }));
    expect(store.getState()).toEqual(disposed);
    expect({
      selection: disposed.selection,
      tabs: disposed.tabs,
      live: disposed.harness.liveCockpitSessionId,
    }).toEqual(intent);
  });

  it("signals response readiness after response subscription and before later listeners", async () => {
    const onResponseListenerReady = vi.fn();

    renderHook(() =>
      usePiRpcEvents(
        "sid-1",
        null,
        pendingPromptRef,
        vi.fn() as never,
        makeSetters(),
        null,
        onResponseListenerReady,
      ),
    );
    await flush();

    expect(onResponseListenerReady).toHaveBeenCalledTimes(1);
    expect(handlers.response).toBeTypeOf("function");
    expect((onPiRpcResponse as unknown as Mock).mock.invocationCallOrder[0]).toBeLessThan(
      onResponseListenerReady.mock.invocationCallOrder[0],
    );
    expect(onResponseListenerReady.mock.invocationCallOrder[0]).toBeLessThan(
      (onPiRpcStatus as unknown as Mock).mock.invocationCallOrder[0],
    );
  });

  it("subscribes, seeds builtins, and refreshes initial pi-rpc state", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    const setAllCommandsMock = setters.setAllCommands as unknown as Mock;
    expect(setAllCommandsMock).toHaveBeenCalled();
    const initialCommands =
      setAllCommandsMock.mock.calls[setAllCommandsMock.mock.calls.length - 1]?.[0] ?? [];
    expect(initialCommands.map((c: { name: string }) => c.name)).toContain("compact");
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
    expect(refreshPiRpcCommands).toHaveBeenCalledWith("sid-1");
    expect(refreshPiRpcSettings).toHaveBeenCalledWith("sid-1");

    act(() => {
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_commands",
        data: { commands: [{ name: "browse", description: "Browse", source: "rpc" }] },
      });
      handlers.workspaceCommands?.({
        sessionId: "sid-1",
        commands: [{ name: "rh-task", description: "Task", source: "agent-command" }],
      });
    });
    await flush();

    const mergedCommands =
      setAllCommandsMock.mock.calls[setAllCommandsMock.mock.calls.length - 1]?.[0] ?? [];
    expect(mergedCommands.map((c: { name: string }) => c.name)).toEqual(
      expect.arrayContaining(["browse", "compact", "rh-task"]),
    );
  });

  it.each(["native-first", "workspace-first"])(
    "uses generic workspace precedence for same-name custom prompts with %s event delivery",
    async (order) => {
      const setters = makeSetters();
      renderHook(() =>
        usePiRpcEvents("sid-1", null, pendingPromptRef, makeDispatch() as never, setters),
      );
      await flush();
      const native = {
        name: "rh-hygiene",
        description: "Independent custom prompt",
        source: "prompt",
      };
      const workspace = {
        name: "rh-hygiene",
        description: "Customized cleanup",
        source: "agent-command",
      };
      const deliverNative = () =>
        handlers.response?.({
          sessionId: "sid-1",
          command: "get_commands",
          data: { commands: [native] },
        });
      const deliverWorkspace = () =>
        handlers.workspaceCommands?.({
          sessionId: "sid-1",
          commands: [workspace],
        });
      act(order === "native-first" ? deliverNative : deliverWorkspace);
      await flush();
      act(order === "native-first" ? deliverWorkspace : deliverNative);
      await flush();
      const calls = (setters.setAllCommands as unknown as Mock).mock.calls;
      expect(
        calls[calls.length - 1][0].filter(
          (command: { name: string }) => command.name === "rh-hygiene",
        ),
      ).toEqual([workspace]);
    },
  );

  it("settles terminal failed prompt responses as visible session errors", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.response?.({
        sessionId: "sid-1",
        command: "prompt",
        success: false,
        data: {},
        error: { message: "Codex error: The usage limit has been reached" },
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      sessionError({
        sessionId: "sid-1",
        message: "Codex error: The usage limit has been reached",
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/flushPendingGitSync",
      payload: { sessionId: "sid-1" },
    });
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
    expect(setters.setCompactionLabel).toHaveBeenCalledWith(null);
  });

  it("keeps non-prompt provider failures visible without settling an unrelated run", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "running" });
      handlers.response?.({
        sessionId: "sid-1",
        command: "resume",
        success: false,
        error: {
          message: "Provider returned error",
          code: 429,
          metadata: {
            raw: "stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.",
          },
        },
      });
    });

    const expectedMessage =
      "Provider returned error (code 429): stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly.";
    expect(dispatch).toHaveBeenCalledWith(
      sessionDiagnostic({ sessionId: "sid-1", message: `resume: ${expectedMessage}` }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
  });

  it.each([
    "You have hit your ChatGPT usage limit (plus plan). Try again in ~2624 min.",
    "Provided authentication token is expired.",
    "An unfamiliar provider refused this attempt",
  ])(
    "projects assistant failure, deduplicates boundaries and settles once: %s",
    async (message) => {
      const store = configureStore({ reducer: { ...syncReducers, piRpc: piRpcSlice.reducer } });
      store.dispatch(sessionConnecting("sid-1"));
      store.dispatch(sessionConnecting("sid-2"));
      renderHook(() =>
        usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, makeSetters()),
      );
      await flush();
      const data = {
        role: "assistant",
        content: [{ type: "text", text: "partial answer" }],
        stopReason: "error",
        errorMessage: message,
        timestamp: 100,
      };
      act(() => {
        handlers.response?.({ sessionId: "sid-1", command: "prompt", success: true });
        handlers.agentStart?.({ sessionId: "sid-1" });
        handlers.messageEnd?.({ sessionId: "sid-1", data });
        handlers.messageEnd?.({ sessionId: "sid-1", data });
        handlers.agentEnd?.({ sessionId: "sid-1", willRetry: false });
        handlers.messageEnd?.({ sessionId: "sid-2", data });
      });
      expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
      expect(store.getState().piRpc.sessions["sid-1"].error).toBe(message);
      expect(store.getState().piRpc.sessions["sid-2"].error).toBeNull();
      expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
      act(() => {
        handlers.done?.({ sessionId: "sid-1" });
        handlers.status?.({ sessionId: "sid-1", status: "idle" });
        handlers.response?.({
          sessionId: "sid-1",
          command: "get_state",
          success: true,
          data: { isStreaming: false },
        });
        handlers.done?.({ sessionId: "sid-1" });
      });
      const session = store.getState().piRpc.sessions["sid-1"];
      expect(session.isRunning).toBe(false);
      expect(session.status).toBe("error");
      expect(session.error).toBe(message);
      expect(
        session.activityLog.filter(
          (entry) => entry.type === "status" && entry.status === `error: ${message}`,
        ),
      ).toHaveLength(1);
      expect(
        session.activityLog.some(
          (entry) => entry.type === "text" && entry.delta === "partial answer",
        ),
      ).toBe(true);
      expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    },
  );

  it("retains distinct failed attempts through recovery and replays history without live effects", async () => {
    const store = configureStore({ reducer: { ...syncReducers, piRpc: piRpcSlice.reducer } });
    store.dispatch(sessionConnecting("sid-1"));
    renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, makeSetters()),
    );
    await flush();
    act(() => {
      handlers.agentStart?.({ sessionId: "sid-1" });
      for (const timestamp of [1, 2]) {
        handlers.messageEnd?.({
          sessionId: "sid-1",
          data: {
            role: "assistant",
            content: [],
            stopReason: "error",
            errorMessage: "Temporary refusal",
            timestamp,
          },
        });
        handlers.agentEnd?.({ sessionId: "sid-1", willRetry: true });
        handlers.progress?.({
          sessionId: "sid-1",
          eventType: "auto_retry_start",
          message: "Temporary refusal",
          attempt: timestamp,
          maxAttempts: 3,
        });
      }
      handlers.response?.({
        sessionId: "sid-1",
        command: "prompt",
        success: false,
        error: "Cannot queue this prompt",
      });
    });
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
    act(() => {
      handlers.messageEnd?.({
        sessionId: "sid-1",
        data: {
          role: "assistant",
          content: [{ type: "text", text: "Recovered" }],
          stopReason: "stop",
          timestamp: 3,
        },
      });
      handlers.done?.({ sessionId: "sid-1" });
    });
    const session = store.getState().piRpc.sessions["sid-1"];
    expect(session.error).toBeNull();
    expect(session.status).toBe("idle");
    expect(
      session.activityLog.filter(
        (entry) => entry.type === "status" && entry.status === "error: Temporary refusal",
      ),
    ).toHaveLength(2);
    const syncs = mockFlushPendingGitSync.mock.calls.length;
    store.dispatch(activityLoaded({ sessionId: "sid-1", entries: session.activityLog }));
    expect(store.getState().piRpc.sessions["sid-1"].error).toBeNull();
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(syncs);
  });

  it("keeps extension diagnostics idle and preserves retry exhaustion through settlement", async () => {
    const store = configureStore({ reducer: { ...syncReducers, piRpc: piRpcSlice.reducer } });
    store.dispatch(sessionConnecting("sid-1"));
    renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, makeSetters()),
    );
    await flush();
    act(() =>
      handlers.progress?.({
        sessionId: "sid-1",
        eventType: "extension_ui_request",
        message: "Extension refused",
      }),
    );
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(false);
    act(() => {
      handlers.agentStart?.({ sessionId: "sid-1" });
      handlers.progress?.({
        sessionId: "sid-1",
        eventType: "auto_retry_failed",
        message: "Retry exhausted",
        attempt: 3,
      });
    });
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    act(() => handlers.done?.({ sessionId: "sid-1" }));
    expect(store.getState().piRpc.sessions["sid-1"].error).toContain("Retry exhausted");
    expect(store.getState().piRpc.sessions["sid-1"].status).toBe("error");
  });

  it("keeps benign non-prompt response failures visible but non-terminal", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_available_models",
        success: false,
        error: { message: "model catalog retry scheduled" },
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      sessionDiagnostic({
        sessionId: "sid-1",
        message: "get_available_models: model catalog retry scheduled",
      }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(sessionError(expect.anything()));
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("settles terminal pi-rpc errors as visible idle cockpit errors", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();
    const rateLimitMessage =
      'Error: 429: {"message":"Provider returned error","code":429,"metadata":{"raw":"stealth/ox-alpha is temporarily rate-limited upstream. Please retry shortly."}}';

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "running" });
      handlers.compactionStart?.({ sessionId: "sid-1", reason: "manual" });
      handlers.error?.({
        sessionId: "sid-1",
        message: rateLimitMessage,
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      sessionError({
        sessionId: "sid-1",
        message: rateLimitMessage,
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/flushPendingGitSync",
      payload: { sessionId: "sid-1" },
    });
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
    expect(setters.setCompactionLabel).toHaveBeenCalledWith(null);
  });

  it("dispatches session, streaming, tool, file, question, done, and error events", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    pendingPromptRef.current = "hello prompt";
    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "connected" });
      handlers.text?.({ sessionId: "sid-1", delta: "hello" });
      handlers.thinking?.({ sessionId: "sid-1", delta: "hmm" });
      handlers.thinkingEnd?.({ sessionId: "sid-1" });
      handlers.messageEnd?.({ sessionId: "sid-1" });
      handlers.toolUse?.({
        sessionId: "sid-1",
        id: "tool-1",
        name: "write",
        input: { path: "src/a.ts" },
      });
      handlers.toolCallUpdate?.({
        sessionId: "sid-1",
        id: "tool-1",
        name: "write",
        input: "partial",
      });
      handlers.toolResult?.({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
      });
      handlers.fileEditing?.({ sessionId: "sid-1", cockpitSessionId: 3, filePath: "src/a.ts" });
      handlers.fileEdited?.({
        sessionId: "sid-1",
        cockpitSessionId: 3,
        filePath: "src/a.ts",
        diffPayload: { before: "a", after: "b" },
      });
      handlers.question?.({
        sessionId: "sid-1",
        id: "q-1",
        method: "select",
        title: "Pick",
        options: ["a"],
        message: "m",
      });
      handlers.done?.({ sessionId: "sid-1" });
      handlers.error?.({ sessionId: "sid-1", message: "boom" });
      handlers.status?.({ sessionId: "sid-1", status: "disconnected" });
    });

    await flush();

    expect(mockSyncOnStart).toHaveBeenCalledTimes(1);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    expect(mockFlushPendingGitSync).toHaveBeenCalledWith({ sessionId: "sid-1" });
    expect(dispatch).toHaveBeenCalledWith(sessionConnected("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(
      agentBusy({ sessionId: 3, now: expect.any(Number), note: "hello prompt" }),
    );
    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "hello" }));
    expect(dispatch).toHaveBeenCalledWith(thinkingReceived({ sessionId: "sid-1", delta: "hmm" }));
    expect(dispatch).toHaveBeenCalledWith(thinkingEnded("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(
      toolUseStarted({
        sessionId: "sid-1",
        id: "tool-1",
        name: "write",
        input: { path: "src/a.ts" },
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      toolCallUpdate({ sessionId: "sid-1", id: "tool-1", name: "write", input: "partial" }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "write",
        filePath: "src/a.ts",
        diffRecordId: undefined,
        diffPayload: undefined,
      }),
    );
    expect(dispatch).toHaveBeenCalledWith({
      type: "harness/processGuidedTaskCreationEvidence",
      payload: {
        sessionId: 3,
        rpcSessionId: "sid-1",
        toolName: "write",
        toolInput: { path: "src/a.ts" },
        resultContent: "ok",
        isError: false,
      },
    });
    expect(dispatch).toHaveBeenCalledWith(fileEditing({ sessionId: 3, path: "src/a.ts" }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "harness/processPiRpcFileEdited",
      payload: {
        sessionId: 3,
        filePath: "src/a.ts",
        diffPayload: { before: "a", after: "b" },
        rpcSessionId: "sid-1",
        toolCallId: undefined,
        toolName: undefined,
      },
    });
    expect(dispatch).toHaveBeenCalledWith(
      questionReceived({
        sessionId: "sid-1",
        id: "q-1",
        method: "select",
        title: "Pick",
        options: ["a"],
        message: "m",
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(dispatch).toHaveBeenCalledWith(sessionError({ sessionId: "sid-1", message: "boom" }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/flushPendingGitSync",
      payload: { sessionId: "sid-1" },
    });
    expect(dispatch).toHaveBeenCalledWith(sessionDisconnected("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(harnessSessionEnded({ sessionId: 3 }));
    expect(dispatch).toHaveBeenCalledWith(cockpitSessionRemoved(3));
    expect(dispatch).toHaveBeenCalledWith(diffRecordsClearedForSession(3));
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
    expect(refreshPiRpcStats).toHaveBeenCalled();
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
  });

  it("coalesces high-frequency text, thinking, and tool-call update bursts per frame", async () => {
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "a" });
      handlers.text?.({ sessionId: "sid-1", delta: "b" });
      handlers.text?.({ sessionId: "sid-1", delta: "c" });
      handlers.thinking?.({ sessionId: "sid-1", delta: "x" });
      handlers.thinking?.({ sessionId: "sid-1", delta: "y" });
      handlers.toolCallUpdate?.({
        sessionId: "sid-1",
        id: "tool-1",
        name: "bash",
        input: '{"command"',
      });
      handlers.toolCallUpdate?.({
        sessionId: "sid-1",
        id: "tool-1",
        name: "bash",
        input: '{"command":"npm test"}',
      });
    });

    expect(dispatch).not.toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "abc" }));

    act(() => {
      vi.advanceTimersByTime(20);
    });

    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "a" }));
    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "bc" }));
    expect(dispatch).toHaveBeenCalledWith(thinkingReceived({ sessionId: "sid-1", delta: "x" }));
    expect(dispatch).toHaveBeenCalledWith(thinkingReceived({ sessionId: "sid-1", delta: "y" }));
    expect(dispatch).toHaveBeenCalledWith(
      toolCallUpdate({
        sessionId: "sid-1",
        id: "tool-1",
        name: "bash",
        input: '{"command":"npm test"}',
      }),
    );
    expect(
      dispatch.mock.calls.filter(([action]) => action.type === textReceived.type),
    ).toHaveLength(2);
    expect(
      dispatch.mock.calls.filter(([action]) => action.type === thinkingReceived.type),
    ).toHaveLength(2);
    expect(
      dispatch.mock.calls.filter(([action]) => action.type === toolCallUpdate.type),
    ).toHaveLength(2);
    const streamActionTypes = dispatch.mock.calls
      .map(([action]) => action.type)
      .filter((type) =>
        [textReceived.type, thinkingReceived.type, toolCallUpdate.type].includes(type),
      );
    expect(streamActionTypes).toEqual([
      textReceived.type,
      textReceived.type,
      thinkingReceived.type,
      thinkingReceived.type,
      toolCallUpdate.type,
      toolCallUpdate.type,
    ]);
  });

  it("settles a completed turn idle promptly on pi-rpc done", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "hello" });
      handlers.done?.({ sessionId: "sid-1" });
    });

    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "hello" }));
    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
  });

  it("keeps agent_end non-terminal until agent_settled/done", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.agentStart?.({ sessionId: "sid-1" });
      handlers.agentEnd?.({ sessionId: "sid-1", willRetry: false });
    });

    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(
      statusReceived({
        sessionId: "sid-1",
        status: "Pi low-level run ended; awaiting settlement",
        running: true,
      }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("projects accumulated tool output without settling the turn", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.toolUse?.({ sessionId: "sid-1", id: "tool-1", name: "bash", input: {} });
      handlers.toolOutputUpdate?.({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        name: "bash",
        partialResult: { content: [{ type: "text", text: "line 1" }] },
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      toolOutputUpdated({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        toolName: "bash",
        content: "line 1",
      }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
  });

  it("keeps repeated empty RPC envelopes quiet in Session while preserving diagnostics and output arrival", async () => {
    const store = configureStore({ reducer: { ...syncReducers, piRpc: piRpcSlice.reducer } });
    store.dispatch(sessionConnecting("sid-1"));
    renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, makeSetters()),
    );
    await flush();
    const inspect = vi.fn();
    const feed = () => (
      <ActivityFeed
        activityLog={store.getState().piRpc.sessions["sid-1"].activityLog}
        isRunning
        onInspectTool={inspect}
      />
    );
    const { container, rerender } = render(feed());
    const update = (partialResult: unknown) => {
      act(() => {
        handlers.toolOutputUpdate?.({
          sessionId: "sid-1",
          toolUseId: "tool-empty",
          name: "custom_tool",
          partialResult,
        });
      });
      rerender(feed());
    };
    for (let i = 0; i < 3; i++) {
      update({ content: [] });
      expect(container.querySelector(".pi-tool-body")).toBeNull();
      expect(container.querySelector(".pi-entry-pre")).toBeNull();
      expect(container.textContent).toContain("custom_tool output");
    }
    const entry = store
      .getState()
      .piRpc.sessions["sid-1"].activityLog.find((item) => item.type === "tool-output-streaming")!;
    expect(entry).toMatchObject({ content: '{\n  "content": []\n}' });
    const diagnostic = render(<ActivityEntry entry={entry} isStreaming />);
    expect(diagnostic.container.querySelector(".pi-entry-pre")?.textContent).toContain(
      '"content": []',
    );
    diagnostic.unmount();
    fireEvent.click(container.querySelector("button")!);
    expect(inspect).toHaveBeenCalledWith("tool-empty");
    update({ content: [{ type: "text", text: "meaningful output" }] });
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe("meaningful output");
    update({ content: [] });
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe("meaningful output");
    update("next output");
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe("next output");
    act(() =>
      handlers.toolResult?.({
        sessionId: "sid-1",
        toolUseId: "tool-empty",
        content: '{"content":[]}',
        isError: false,
      }),
    );
    rerender(feed());
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe('{"content":[]}');
    expect(
      store
        .getState()
        .piRpc.sessions["sid-1"].activityLog.some((item) => item.type === "tool-output-streaming"),
    ).toBe(false);
  });

  it.each([
    ["empty envelope", { content: [] }, true],
    ["null", null, true],
    ["undefined", undefined, true],
    ["empty string", "", true],
    ["literal JSON", '{"content":[]}', false],
    ["text-block JSON", { content: [{ type: "text", text: '{"content":[]}' }] }, false],
    ["whitespace", " \n ", false],
    ["image", { content: [{ type: "image", data: "image-bytes", mimeType: "image/png" }] }, false],
    ["empty text block", { content: [{ type: "text", text: "" }] }, false],
    ["error", { content: [], error: "failed" }, false],
    ["details", { content: [], details: { progress: 1 } }, false],
    ["unknown field", { content: [], custom: false }, false],
    ["unknown object", {}, false],
    ["array", [], false],
  ])(
    "classifies %s from original RPC provenance without changing diagnostic serialization",
    async (_label, partialResult, empty) => {
      const store = configureStore({ reducer: { ...syncReducers, piRpc: piRpcSlice.reducer } });
      store.dispatch(sessionConnecting("sid-1"));
      renderHook(() =>
        usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, makeSetters()),
      );
      await flush();
      act(() =>
        handlers.toolOutputUpdate?.({
          sessionId: "sid-1",
          toolUseId: "tool-1",
          name: "bash",
          partialResult,
        }),
      );
      const activityLog = store.getState().piRpc.sessions["sid-1"].activityLog;
      const entry = activityLog.find((item) => item.type === "tool-output-streaming")!;
      const { container } = render(<ActivityFeed activityLog={activityLog} isRunning />);
      expect(container.querySelector(".pi-tool-body") === null).toBe(empty);
      if (entry.type !== "tool-output-streaming") throw new Error("Missing streaming entry");
      if (!empty) expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(entry.content);
      if (partialResult === null || partialResult === undefined) expect(entry.content).toBe("");
      if (typeof partialResult === "string") expect(entry.content).toBe(partialResult);
      if (
        typeof partialResult === "object" &&
        partialResult !== null &&
        !String(_label).startsWith("text-block")
      ) {
        expect(entry.content).toBe(JSON.stringify(partialResult, null, 2));
      }
    },
  );

  it("connects dropped-reply recovery, exhaustion and manual restart to real state without navigation", async () => {
    vi.useFakeTimers();
    for (let i = 1; i <= 6; i++)
      vi.mocked(probePiRpcState).mockReturnValueOnce({
        requestId: `probe-${i}`,
        sent: Promise.resolve(),
      });
    const store = configureStore({
      reducer: {
        ...syncReducers,
        piRpc: piRpcSlice.reducer,
        harness: harnessSlice.reducer,
        selection: selectionSlice.reducer,
        tabs: tabsSlice.reducer,
      },
    });
    store.dispatch(sessionConnecting("sid-1"));
    const intent = {
      selection: store.getState().selection,
      tabs: store.getState().tabs,
      live: store.getState().harness.liveCockpitSessionId,
    };
    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, store.dispatch as never, makeSetters()),
    );
    await flush();
    act(() => {
      handlers.agentStart?.({ sessionId: "sid-1" });
      handlers.text?.({ sessionId: "sid-1", delta: "Complete answer" });
      vi.advanceTimersByTime(60_000);
    });
    expect(probePiRpcState).toHaveBeenCalledTimes(2);
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    const idleReply = (responseId: string) =>
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_state",
        responseId,
        success: true,
        data: { isStreaming: false, isCompacting: false, pendingMessageCount: 0 },
      });
    act(() => idleReply("probe-1"));
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    act(() => {
      idleReply("probe-2");
      idleReply("probe-2");
    });
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(false);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    act(() => {
      handlers.agentStart?.({ sessionId: "sid-1" });
      vi.advanceTimersByTime(200_000);
    });
    expect(probePiRpcState).toHaveBeenCalledTimes(5);
    const stalled = store.getState().piRpc.sessions["sid-1"];
    expect(stalled.isRunning).toBe(true);
    expect(
      stalled.activityLog.filter(
        (entry) => entry.type === "status" && entry.status.includes("after 3 checks"),
      ),
    ).toHaveLength(1);
    expect(stalled.activityLog).toContainEqual(
      expect.objectContaining({ type: "text", delta: "Complete answer" }),
    );
    act(() => {
      handlers.response?.({ sessionId: "sid-1", command: "abort", success: true, data: {} });
      handlers.agentStart?.({ sessionId: "sid-1" });
      vi.advanceTimersByTime(30_000);
      idleReply("probe-5");
    });
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(true);
    act(() => idleReply("probe-6"));
    expect(store.getState().piRpc.sessions["sid-1"].isRunning).toBe(false);
    expect({
      selection: store.getState().selection,
      tabs: store.getState().tabs,
      live: store.getState().harness.liveCockpitSessionId,
    }).toEqual(intent);
    unmount();
  });

  it("checks quiet running sessions and reconciles a missed settlement from get_state", async () => {
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "quiet soon" });
      vi.advanceTimersByTime(30_000);
    });

    expect(probePiRpcState).toHaveBeenCalledWith("sid-1");
    expect(dispatch).toHaveBeenCalledWith(
      statusReceived({
        sessionId: "sid-1",
        status:
          "Pi is quiet; checking RPC state. If it stays unresponsive, use Ctrl+C or Escape for manual recovery.",
        running: true,
      }),
    );

    act(() => {
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_state",
        success: true,
        responseId: "quiet-probe",
        data: { isStreaming: false, isCompacting: false, pendingMessageCount: 0 },
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      statusReceived({
        sessionId: "sid-1",
        status:
          "Pi RPC state reports no active stream or pending messages; reconciling missed settlement.",
        running: true,
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("settles normal compact completion from inactive get_state without the missed-settlement diagnostic", async () => {
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.compactionStart?.({ sessionId: "sid-1", reason: "manual" });
      handlers.compactionEnd?.({
        sessionId: "sid-1",
        reason: "manual",
        result: { summary: "fixture" },
      });
    });

    expect(probePiRpcState).toHaveBeenCalledWith("sid-1");

    act(() => {
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_state",
        success: true,
        responseId: "quiet-probe",
        data: { isStreaming: false, isCompacting: false, pendingMessageCount: 0 },
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      compactionEnded({
        sessionId: "sid-1",
        reason: "manual",
        aborted: undefined,
        willRetry: undefined,
        errorMessage: undefined,
      }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(
      statusReceived({
        sessionId: "sid-1",
        status:
          "Pi RPC state reports no active stream or pending messages; reconciling missed settlement.",
        running: true,
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("keeps quiet sessions running when get_state reports active liveness", async () => {
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "quiet soon" });
      vi.advanceTimersByTime(30_000);
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_state",
        success: true,
        responseId: "quiet-probe",
        data: { isStreaming: true, isCompacting: false, pendingMessageCount: 2 },
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      statusReceived({
        sessionId: "sid-1",
        status: "Pi is still active · 2 pending",
        running: true,
      }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
  });

  it("rejects stale quiet-session get_state responses after newer activity", async () => {
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "quiet soon" });
      vi.advanceTimersByTime(30_000);
      handlers.text?.({ sessionId: "sid-1", delta: "still active" });
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_state",
        success: true,
        responseId: "quiet-probe",
        data: { isStreaming: false, isCompacting: false, pendingMessageCount: 0 },
      });
    });

    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
  });

  it("reconciles message_end authoritative final text without ending the turn", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "partial" });
      handlers.messageEnd?.({
        sessionId: "sid-1",
        data: { role: "assistant", content: [{ type: "text", text: "partial final" }] },
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      messageFinalized({
        sessionId: "sid-1",
        text: "partial final",
        thinking: "",
        appendIfMissing: true,
      }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
  });

  it("finalizes an empty assistant message without settling the run", async () => {
    const dispatch = makeDispatch();
    renderHook(() =>
      usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, makeSetters()),
    );
    await flush();
    act(() =>
      handlers.messageEnd?.({ sessionId: "sid-1", data: { role: "assistant", content: [] } }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      messageFinalized({ sessionId: "sid-1", text: "", thinking: "", appendIfMissing: true }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
  });

  it("passes message_end ids through assistant finalization for durable overlap dedupe", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.messageEnd?.({
        sessionId: "sid-1",
        data: {
          id: "msg-final-1",
          role: "assistant",
          content: [{ type: "text", text: "final from history" }],
        },
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      messageFinalized({
        sessionId: "sid-1",
        text: "final from history",
        thinking: "",
        appendIfMissing: true,
        messageId: "msg-final-1",
      }),
    );
  });

  it("ignores user-role message_end text so a prompt echo cannot finalize assistant activity", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.messageEnd?.({
        sessionId: "sid-1",
        data: { role: "user", content: [{ type: "text", text: "next prompt" }] },
      });
    });

    expect(dispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: messageFinalized.type }),
    );
    expect(refreshPiRpcStats).toHaveBeenCalledWith("sid-1");
  });

  it("does not treat message_end as a terminal turn boundary", async () => {
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "partial answer" });
      handlers.messageEnd?.({ sessionId: "sid-1" });
      vi.advanceTimersByTime(10_000);
    });

    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(
      textReceived({ sessionId: "sid-1", delta: "partial answer" }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
    expect(refreshPiRpcStats).toHaveBeenCalledWith("sid-1");
  });

  it("keeps an active turn running when status idle arrives without done", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "still working" });
      handlers.status?.({ sessionId: "sid-1", status: "idle" });
    });

    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
  });

  it("lets activity resume after a non-terminal message_end without an idle transition", async () => {
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "first" });
      handlers.messageEnd?.({ sessionId: "sid-1" });
      vi.advanceTimersByTime(1_000);
      handlers.thinking?.({ sessionId: "sid-1", delta: "resumed" });
      vi.advanceTimersByTime(10_000);
    });

    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "first" }));
    expect(dispatch).toHaveBeenCalledWith(
      thinkingReceived({ sessionId: "sid-1", delta: "resumed" }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("applies idle status immediately when no active turn is running", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "idle" });
    });

    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("deduplicates backend status idle after pi-rpc done", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "hello" });
      handlers.done?.({ sessionId: "sid-1" });
      handlers.status?.({ sessionId: "sid-1", status: "idle" });
    });

    expect(
      dispatch.mock.calls.filter(([action]) => action.type === turnIdle("sid-1").type),
    ).toHaveLength(1);
    expect(
      dispatch.mock.calls.filter(
        ([action]) => action.type === agentIdle({ sessionId: 3, now: 0 }).type,
      ),
    ).toHaveLength(1);
  });

  it("lets disconnect terminate an active turn without routing a normal idle", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "hello" });
      handlers.status?.({ sessionId: "sid-1", status: "disconnected" });
    });

    expect(dispatch).toHaveBeenCalledWith(sessionDisconnected("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(harnessSessionEnded({ sessionId: 3 }));
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("suppresses transient context overflow errors while compaction recovers", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.error?.({
        sessionId: "sid-1",
        message: "Codex error: context_length_exceeded",
        isContextOverflow: true,
      });
      handlers.compactionStart?.({ sessionId: "sid-1", reason: "overflow" });
      handlers.compactionEnd?.({
        sessionId: "sid-1",
        reason: "overflow",
        result: { summary: "fixture" },
        willRetry: true,
      });
    });

    expect(dispatch).not.toHaveBeenCalledWith(
      sessionError({ sessionId: "sid-1", message: "Codex error: context_length_exceeded" }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      compactionStarted({ sessionId: "sid-1", reason: "overflow" }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      compactionEnded({
        sessionId: "sid-1",
        reason: "overflow",
        aborted: undefined,
        willRetry: true,
        errorMessage: undefined,
      }),
    );
    expect(setters.setCompactionLabel).toHaveBeenCalledWith(
      "Context overflow detected, Auto-compacting...",
    );
    expect(setters.setIsCompacting).toHaveBeenCalledWith(true);
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
  });

  it("surfaces terminal compaction failures as session errors", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.compactionStart?.({ sessionId: "sid-1", reason: "overflow" });
      handlers.compactionEnd?.({
        sessionId: "sid-1",
        reason: "overflow",
        willRetry: false,
        errorMessage: "Context overflow recovery failed",
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      compactionEnded({
        sessionId: "sid-1",
        reason: "overflow",
        aborted: undefined,
        willRetry: false,
        errorMessage: "Context overflow recovery failed",
      }),
    );
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
    expect(setters.setCompactionLabel).toHaveBeenCalledWith(null);
  });

  it("retries Pi turn-done git sync after watcher debounce can mark edited harness files", async () => {
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.done?.({ sessionId: "sid-1" });
    });

    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/flushPendingGitSync",
      payload: { sessionId: "sid-1" },
    });

    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(2);
  });

  it("does not run native Pi git sync by default in dev builds", async () => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
    vi.useFakeTimers();
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "connected" });
      handlers.done?.({ sessionId: "sid-1" });
      handlers.status?.({ sessionId: "sid-1", status: "disconnected" });
      vi.advanceTimersByTime(200);
    });
    await flush();

    expect(mockSyncOnStart).not.toHaveBeenCalled();
    expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
  });

  it("routes tool-result diffs into the hook-owned cockpit session", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 7, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.toolUse?.({
        sessionId: "sid-1",
        id: "tool-1",
        name: "edit",
        input: { path: "src/a.ts" },
      });
      handlers.toolResult?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        diffPayload: { before: "const value = 8;", after: "const value = 9;" },
      });
    });
    await flush();

    expect(dispatch).toHaveBeenCalledWith(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "edit",
        filePath: "src/a.ts",
        diffRecordId: `pi:7:tool-1:src/a.ts:${diffPayloadIdentity({ before: "const value = 8;", after: "const value = 9;" })}`,
        diffPayload: undefined,
      }),
    );
    expect(dispatch).toHaveBeenCalledWith({
      type: "harness/processPiRpcFileEdited",
      payload: {
        sessionId: 7,
        filePath: "src/a.ts",
        diffPayload: { before: "const value = 8;", after: "const value = 9;" },
        rpcSessionId: "sid-1",
        toolCallId: "tool-1",
        toolName: "edit",
      },
    });
  });

  it("ignores cockpit diff payloads not owned by the hook session", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 7, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.fileEdited?.({
        sessionId: "sid-1",
        cockpitSessionId: 999,
        filePath: "src/a.ts",
        diffPayload: { before: "a", after: "b" },
        toolUseId: "tool-1",
        name: "edit",
      });
    });
    await flush();

    expect(mockProcessPiRpcFileEdited).not.toHaveBeenCalled();
  });

  it("retains one canonical live diff for a write-created file", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();
    const diffPayload: PiRpcDiffPayload = {
      before: "",
      after: "export const created = true;\n",
      source: "pi-rpc",
      toolCallId: "write-1",
      toolName: "write",
      hunks: [
        {
          toolCallId: "write-1",
          toolName: "write",
          path: "/ws/src/new.ts",
          beforeStartLine: null,
          beforeEndLine: null,
          afterStartLine: 1,
          afterEndLine: 2,
          oldText: "",
          newText: "export const created = true;\n",
          matchStatus: "write",
        },
      ],
    };

    renderHook(() =>
      usePiRpcEvents("sid-1", 7, pendingPromptRef, dispatch as never, setters, "/ws"),
    );
    await flush();

    act(() => {
      handlers.toolCallUpdate?.({
        sessionId: "sid-1",
        id: "write-1",
        name: "write",
        input: JSON.stringify({ path: "src/new.ts", content: diffPayload.after }),
      });
      handlers.fileEdited?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        toolUseId: "write-1",
        name: "write",
        filePath: "/ws/src/new.ts",
        diffPayload,
      });
      handlers.toolResult?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        toolUseId: "write-1",
        content: "ok",
        isError: false,
        diffPayload,
      });
    });
    await flush();

    expect(mockProcessPiRpcFileEdited).toHaveBeenCalledTimes(1);
    expect(mockProcessPiRpcFileEdited).toHaveBeenCalledWith({
      sessionId: 7,
      filePath: "/ws/src/new.ts",
      diffPayload,
      rpcSessionId: "sid-1",
      toolCallId: "write-1",
      toolName: "write",
    });
  });

  it("deduplicates file-edited and tool-result diffs for the same canonical path", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    renderHook(() =>
      usePiRpcEvents("sid-1", 7, pendingPromptRef, dispatch as never, setters, "/ws"),
    );
    await flush();

    act(() => {
      handlers.toolUse?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        id: "tool-1",
        name: "edit",
        input: { path: "src/a.ts" },
      });
      handlers.fileEdited?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        toolUseId: "tool-1",
        name: "edit",
        filePath: "/ws/src/a.ts",
        diffPayload: { before: "a", after: "b" },
      });
      handlers.toolResult?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        diffPayload: { before: "a", after: "b" },
      });
    });
    await flush();

    expect(mockProcessPiRpcFileEdited).toHaveBeenCalledTimes(1);
    expect(mockProcessPiRpcFileEdited).toHaveBeenCalledWith({
      sessionId: 7,
      filePath: "/ws/src/a.ts",
      diffPayload: { before: "a", after: "b" },
      rpcSessionId: "sid-1",
      toolCallId: "tool-1",
      toolName: "edit",
    });
    expect(dispatch).toHaveBeenCalledWith(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "edit",
        filePath: "src/a.ts",
        diffRecordId: `pi:7:tool-1:/ws/src/a.ts:${diffPayloadIdentity({ before: "a", after: "b" })}`,
        diffPayload: undefined,
      }),
    );
  });

  it("routes native Pi git sync failures to the toolbar git diagnostic", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();
    mockSyncOnStart.mockRejectedValue(new Error("fetch failed"));

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "connected" });
    });
    await flush();

    expect(dispatch).toHaveBeenCalledWith(
      gitSyncDiagnosticSet({
        source: "pi-start",
        severity: "error",
        message: "Pi git sync failed: fetch failed",
        retryable: false,
        updatedAt: expect.any(Number),
      }),
    );
  });

  it("marks Pi start index.lock git sync failures as retryable toolbar diagnostics", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();
    mockSyncOnStart.mockRejectedValue(
      new Error(
        "Git command failed in /ws: fatal: Unable to create '/ws/.git/index.lock': File exists. Another git process seems to be running in this repository.",
      ),
    );

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "connected" });
    });
    await flush();

    expect(dispatch).toHaveBeenCalledWith(
      gitSyncDiagnosticSet({
        source: "pi-start",
        severity: "error",
        message: expect.stringContaining(".git/index.lock"),
        retryable: true,
        updatedAt: expect.any(Number),
      }),
    );
  });

  // T0991 pre-extraction contract probe: real subscription/router and Redux facts;
  // only the native Git promise and existing transport/foreign effects are replaced.
  it.each([
    ["success", "unmount"],
    ["failure", "unmount"],
    ["success", "workspace switch"],
    ["failure", "workspace switch"],
  ] as const)("does not publish a late start-sync %s after %s", async (outcome, disposal) => {
    let complete!: (message: string) => void;
    let fail!: (error: Error) => void;
    mockSyncOnStart.mockReturnValueOnce(
      new Promise<string>((resolve, reject) => {
        complete = resolve;
        fail = reject;
      }),
    );
    const store = configureStore({
      reducer: { ...syncReducers, piRpc: piRpcSlice.reducer, git: gitSlice.reducer },
    });
    const setters = makeSetters();
    const { unmount, rerender } = renderHook(
      ({ workspaceRoot }) =>
        usePiRpcEvents(
          "sid-1",
          null,
          pendingPromptRef,
          store.dispatch as never,
          setters,
          workspaceRoot,
        ),
      { initialProps: { workspaceRoot: "/ws" } },
    );
    await flush();
    act(() => handlers.status?.({ sessionId: "sid-1", status: "connected" }));
    expect(mockSyncOnStart).toHaveBeenCalledTimes(1);
    if (disposal === "unmount") unmount();
    else {
      rerender({ workspaceRoot: "/new-workspace" });
      await flush();
    }
    // A later owner has published a current diagnostic. The disposed session
    // must neither clear it on success nor replace it on failure.
    store.dispatch(
      gitSyncDiagnosticSet({
        source: "pi-start",
        severity: "warning",
        message: "Current workspace diagnostic",
        retryable: false,
        updatedAt: 123,
      }),
    );
    const beforeCompletion = store.getState();
    await act(async () => {
      if (outcome === "success") complete("Workspace already up to date.");
      else fail(new Error("Old workspace sync failed"));
      await Promise.resolve();
    });
    expect(store.getState()).toEqual(beforeCompletion);
  });

  it("cleans up a listener registration that resolves after unmount", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();
    const lateUnlisten = vi.fn();
    let resolveResponse!: (unlisten: () => void) => void;
    const pendingResponse = new Promise<() => void>((resolve) => {
      resolveResponse = resolve;
    });
    vi.mocked(onPiRpcResponse).mockReturnValueOnce(pendingResponse);

    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters),
    );
    unmount();
    resolveResponse(lateUnlisten);
    await flush();

    expect(lateUnlisten).toHaveBeenCalledOnce();
  });

  it("cleans up registered listeners on unmount", async () => {
    const dispatch = makeDispatch();
    const setters = makeSetters();

    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters),
    );
    await flush();
    unmount();

    expect(unlisten).toHaveBeenCalled();
  });
});
