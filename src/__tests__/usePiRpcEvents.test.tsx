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
  harnessSessionEnded,
  harnessSlice,
} from "../store/slices/harnessSlice";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { gitSlice, gitSyncDiagnosticSet } from "../features/git/state/gitSlice";
import { usePiRpcEvents, type PiRpcEventSetters } from "../hooks/usePiRpcEvents";

const {
  handlers,
  unlisten,
  mockProcessGuidedTaskCreationEvidence,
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

function navigationStore(...ids: string[]) {
  const store = configureStore({
    reducer: {
      ...syncReducers,
      piRpc: piRpcSlice.reducer,
      harness: harnessSlice.reducer,
      selection: selectionSlice.reducer,
      tabs: tabsSlice.reducer,
    },
  });
  for (const id of ids) store.dispatch(sessionConnecting(id));
  return store;
}

function eventStore(...ids: string[]) {
  if (!ids.length) ids = ["sid-1"];
  const store = navigationStore(...ids);
  for (const id of ids) store.dispatch(sessionConnected(id));
  return store;
}

async function renderStoreHook(store: ReturnType<typeof eventStore>) {
  const sessionId = "sid-1";
  const update = (patch: Parameters<typeof sessionStatusSnapshotUpdated>[0]) =>
    void store.dispatch(sessionStatusSnapshotUpdated(patch));
  const setters: PiRpcEventSetters = {
    ...makeSetters(),
    setSessionUserMessageCount: (sessionUserMessageCount, sessionPath) =>
      void store.dispatch(
        sessionUserMessageCountReceived({ sessionId, sessionUserMessageCount, sessionPath }),
      ),
    setSessionCompactionCount: (sessionCompactionCount, sessionPath) =>
      void store.dispatch(
        sessionCompactionCountReceived({ sessionId, sessionCompactionCount, sessionPath }),
      ),
    setSessionUsage: (sessionUsage, sessionPath) =>
      void store.dispatch(sessionUsageReceived({ sessionId, sessionUsage, sessionPath })),
    setSessionCost: (sessionCost) => update({ sessionId, sessionCost }),
    setContextPct: (contextPct) => update({ sessionId, contextPct }),
    setCurrentModel: (currentModel, contextWindow) =>
      update({ sessionId, currentModel, contextWindow }),
  };
  const { unmount } = renderHook(() =>
    usePiRpcEvents(sessionId, null, store.dispatch as never, setters),
  );
  await flush();
  return unmount;
}

function replyAfterUnmount(unmount: () => void, data: unknown) {
  const late = handlers.response;
  unmount();
  act(() => late?.({ sessionId: "sid-1", command: "get_session_stats", success: true, data }));
}

async function connectingHook(...ids: string[]) {
  const store = navigationStore(...ids);
  renderHook(() => usePiRpcEvents("sid-1", null, store.dispatch as never, makeSetters()));
  await flush();
  return store;
}

function sessionOf(store: { getState: () => Pick<RootState, "piRpc"> }, id = "sid-1") {
  return store.getState().piRpc.sessions[id];
}

function send(name: string, payload: Record<string, unknown> = {}) {
  handlers[name]!({ sessionId: "sid-1", ...payload });
}

function emit(name: string, payload: Record<string, unknown> = {}) {
  act(() => send(name, payload));
}

function reply(
  command: string,
  data: unknown,
  wire: { responseId?: string; success?: boolean; sessionId?: string } = {},
) {
  emit("response", { command, data, success: true, ...wire });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

async function observeDispatch(cockpitId: number | null = 3) {
  const dispatch = makeDispatch();
  const setters = makeSetters();
  const hook = renderHook(() => usePiRpcEvents("sid-1", cockpitId, dispatch as never, setters));
  await flush();
  return { ...hook, dispatch, setters };
}

describe("usePiRpcEvents", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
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

  it.each([
    ["user", "sessionUserMessageCount"],
    ["compaction", "sessionCompactionCount"],
  ] as const)(
    "routes saved %s totals only for the confirmed session identity",
    async (kind, field) => {
      const store = eventStore();
      const unmount = await renderStoreHook(store);
      const count = () => sessionOf(store)[field];
      const stats = (value: unknown, sessionId = "saved", sessionFile = "/saved") =>
        reply("get_session_stats", { sessionId, sessionFile, [field]: value });
      stats(99);
      expect(count()).toBeNull();
      reply("get_state", { sessionId: "saved", sessionFile: "/saved" });
      stats(2);
      stats(2);
      stats(99, "foreign", "/foreign");
      expect(count()).toBe(2);
      emit("agentStart");
      emit("compactionStart", { reason: "manual" });
      emit("compactionEnd", { reason: "manual", result: { summary: "fixture" }, willRetry: true });
      expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
      expect(count()).toBe(2);
      expect(sessionOf(store).isRunning).toBe(true);
      for (const failure of [{ aborted: true, willRetry: true }, { errorMessage: "Failed" }]) {
        vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
        emit("compactionStart", { reason: "overflow" });
        emit("compactionEnd", { reason: "overflow", ...failure });
        expect(refreshPiRpcSessionSnapshot).not.toHaveBeenCalled();
      }
      reply(
        "get_session_stats",
        { sessionId: "foreign", sessionFile: "/foreign" },
        { success: false },
      );
      expect(count()).toBe(2);
      stats("2");
      expect(count()).toBeNull();
      stats(2);
      reply("get_session_stats", null, { success: false });
      expect(count()).toBeNull();
      stats(2);
      reply(
        "get_state",
        { sessionId: "new", sessionFile: "/new" },
        { responseId: "context-usage-1" },
      );
      stats(99);
      expect(count()).toBeNull();
      stats(0, "new", "/new");
      expect(count()).toBe(0);
      if (kind === "user") {
        reply("new_session", {});
        expect(count()).toBeNull();
      }
      replyAfterUnmount(unmount, { sessionId: "new", sessionFile: "/new", [field]: 99 });
      expect(count()).toBe(kind === "user" ? null : 0);
    },
  );

  it("projects originating stats into Cost and Cache hit before settling the turn", async () => {
    const store = eventStore();
    const unmount = await renderStoreHook(store);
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
    const value = (label: string) => view.getByText(label).nextElementSibling?.textContent;
    const stats = (
      cacheRead: number,
      cost: number,
      sessionFile: string | null = null,
      sessionId = "pi-A",
    ) =>
      reply("get_session_stats", {
        sessionId,
        sessionFile,
        cost,
        tokens: { input: 100, cacheWrite: 100, cacheRead, output: 9999 },
      });
    const before = store.getState();
    stats(300, 0.03);
    expect(value("Cache hit")).toBe("—");
    reply("get_state", { sessionId: "pi-A", sessionFile: null });
    emit("agentStart");
    for (const [cacheRead, cost, percent] of [
      [300, 0.03, "60.0%"],
      [800, 0.06, "80.0%"],
    ] as const) {
      emit("messageEnd", {
        message: { role: "assistant", content: [{ type: "text", text: "Step" }] },
      });
      expect(refreshPiRpcStats).toHaveBeenLastCalledWith("sid-1");
      stats(cacheRead, cost);
      stats(0, 0, "/foreign.jsonl", "foreign");
      expect(value("Cache hit")).toBe(percent);
      expect(value("Cost")).toBe(`$${cost.toFixed(2)}`);
      expect(sessionOf(store).isRunning).toBe(true);
    }
    emit("done");
    stats(1800, 0.09);
    expect(value("Cache hit")).toBe("90.0%");
    expect(value("Cost")).toBe("$0.09");
    expect(sessionOf(store).isRunning).toBe(false);
    replyAfterUnmount(unmount, {
      sessionId: "pi-A",
      sessionFile: "/A.jsonl",
      tokens: { input: 100, cacheWrite: 100, cacheRead: 0 },
    });
    expect(value("Cache hit")).toBe("90.0%");
    expect(store.getState()).toMatchObject({
      selection: before.selection,
      tabs: before.tabs,
      harness: { liveCockpitSessionId: before.harness.liveCockpitSessionId },
    });
  });

  it("invalidates the connected Context bar after compaction and accepts only fresh values for that session", async () => {
    const store = eventStore("sid-1", "sid-2");
    store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "sid-2", contextPct: 73 }));
    await renderStoreHook(store);
    function Indicators({ sessionId }: { sessionId: string }) {
      const snapshot = useSelector((state: RootState) =>
        selectPiSessionStatusSnapshotForSession(state, sessionId),
      );
      return (
        <SessionIndicatorSet
          {...snapshot}
          elapsed={null}
          onOpenModelPicker={vi.fn()}
          onOpenThinkingPicker={vi.fn()}
        />
      );
    }
    const renderFor = (id: string) => (
      <Provider stabilityCheck="always" store={store}>
        <Indicators sessionId={id} />
      </Provider>
    );
    const view = render(renderFor("sid-1"));
    const bar = () => view.getByRole("progressbar", { name: "Context used" });
    const identity = { sessionId: "pi-A", sessionFile: "/A.jsonl" };
    const state = { ...identity, model: { provider: "p", id: "A", contextWindow: 500000 } };
    const stats = (percent: number, responseId?: string) =>
      reply("get_session_stats", { ...identity, contextUsage: { percent } }, { responseId });
    reply("get_state", state);
    stats(42);
    reply("get_state", state);
    expect(bar()).toHaveAttribute("aria-valuenow", "42");
    emit("compactionStart", { reason: "manual", recoverySequence: 1 });
    emit("compactionEnd", {
      reason: "manual",
      recoverySequence: 2,
      result: { summary: "replacement" },
    });
    const unknown = () => {
      expect(bar()).toHaveTextContent("? · 500K");
      expect(bar()).not.toHaveAttribute("aria-valuenow");
      expect(bar().querySelector(".pi-context-fill")).toBeNull();
    };
    stats(99);
    reply(
      "get_session_stats",
      { contextUsage: { percent: null } },
      { responseId: "context-usage-1" },
    );
    unknown();
    view.rerender(renderFor("sid-2"));
    expect(bar()).toHaveAttribute("aria-valuenow", "73");
    view.rerender(renderFor("sid-1"));
    unknown();
    stats(17, "context-usage-2");
    stats(99, "context-usage-2");
    expect(bar()).toHaveAttribute("aria-valuenow", "17");
    expect(bar().querySelector(".pi-context-fill")).toHaveStyle({ width: "17%" });
    emit("status", { status: "disconnected" });
    stats(99, "context-usage-3");
    expect(bar()).toHaveAttribute("aria-valuenow", "0");
  });

  it("refreshes originating model and thinking facts only while subscribed", async () => {
    const store = navigationStore("sid-1");
    const setters = makeSetters();
    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, store.dispatch as never, setters),
    );
    await flush();
    const model = (sessionId: string, contextWindow: number) => ({
      sessionId,
      command: "get_state",
      success: true,
      data: { model: { provider: "p", id: "A", contextWindow } },
    });
    const thinking = (sessionId = "sid-1") =>
      handlers.progress?.({ sessionId, eventType: "thinking_level_changed", message: "changed" });
    vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
    act(() => {
      handlers.response?.(model("foreign", 1000000));
      thinking("foreign");
    });
    expect(setters.setCurrentModel).not.toHaveBeenCalled();
    expect(refreshPiRpcSessionSnapshot).not.toHaveBeenCalled();
    act(() => {
      handlers.response?.(model("sid-1", 200000));
      thinking();
    });
    expect(setters.setCurrentModel).toHaveBeenLastCalledWith("p/A", 200000);
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledExactlyOnceWith("sid-1");
    expect(sessionOf(store).isRunning).toBe(false);
    const retained = { ...handlers };
    unmount();
    vi.mocked(refreshPiRpcSessionSnapshot).mockClear();
    act(() => {
      retained.response?.(model("sid-1", 1000000));
      retained.progress?.({
        sessionId: "sid-1",
        eventType: "thinking_level_changed",
        message: "changed",
      });
    });
    expect(setters.setCurrentModel).toHaveBeenCalledTimes(1);
    expect(refreshPiRpcSessionSnapshot).not.toHaveBeenCalled();
  });

  it("shows the Kanban auto-continue stop notice without restarting an idle session", async () => {
    const store = await connectingHook("sid-1");
    const notice = "Stopped 3 times without a recorded blocker.";
    emit("progress", { eventType: "kanban_auto_continue", message: notice });
    const session = sessionOf(store);
    expect(session.isRunning).toBe(false);
    expect(session.activityLog).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "status", status: notice })]),
    );
  });

  it("accepts deferred work after settlement without reentrant start or duplicate git flush", async () => {
    const store = await connectingHook("sid-1");
    act(() => {
      send("agentStart");
      send("text", { delta: "First" });
      send("done");
    });
    expect(sessionOf(store).isRunning).toBe(false);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    await flush();
    act(() => {
      send("agentStart");
      send("text", { delta: "Follow-up" });
      send("agentEnd");
    });
    expect(sessionOf(store).isRunning).toBe(true);
    act(() => {
      send("done");
      send("done");
    });
    expect(sessionOf(store).isRunning).toBe(false);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(2);
  });

  it("protects connected stream → finalize → settle → switch/dispose state without navigation", async () => {
    const store = navigationStore("sid-1", "sid-2");
    const intent = {
      selection: store.getState().selection,
      tabs: store.getState().tabs,
      live: store.getState().harness.liveCockpitSessionId,
    };
    const setters = makeSetters();
    const { rerender, unmount } = renderHook(
      ({ sid }) => usePiRpcEvents(sid, null, store.dispatch as never, setters),
      { initialProps: { sid: "sid-1" } },
    );
    await flush();
    const oldHandlers = { ...handlers };
    emit("status", { status: "connected" });
    expect(sessionOf(store).sessionTiming?.phase).toBe("idle");
    act(() => {
      send("text", { delta: "Answer" });
      send("thinking", { delta: "Reasoning" });
      send("messageEnd", {
        data: {
          id: "final-1",
          role: "assistant",
          content: [
            { type: "text", text: "Answer complete" },
            { type: "thinking", thinking: "Reasoning complete" },
          ],
        },
      });
      send("agentEnd");
    });
    expect(sessionOf(store).isRunning).toBe(true);
    act(() => {
      send("done");
      send("done");
      send("status", { status: "idle" });
    });
    const settled = sessionOf(store);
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
      send("messageEnd", { data: { role: "assistant", content: [] } });
      handlers.text?.({ sessionId: "sid-2", delta: "Second" });
      handlers.done?.({ sessionId: "sid-2" });
    });
    expect(sessionOf(store)).toEqual(settled);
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

  it.each(["native-first", "workspace-first"])(
    "subscribes in order, refreshes state, and merges commands (%s)",
    async (order) => {
      const ready = vi.fn();
      const setters = makeSetters();
      renderHook(() =>
        usePiRpcEvents("sid-1", null, makeDispatch() as never, setters, null, ready),
      );
      await flush();
      expect(ready).toHaveBeenCalledOnce();
      expect((onPiRpcResponse as unknown as Mock).mock.invocationCallOrder[0]).toBeLessThan(
        ready.mock.invocationCallOrder[0],
      );
      expect(ready.mock.invocationCallOrder[0]).toBeLessThan(
        (onPiRpcStatus as unknown as Mock).mock.invocationCallOrder[0],
      );
      for (const refresh of [
        refreshPiRpcSessionSnapshot,
        refreshPiRpcCommands,
        refreshPiRpcSettings,
      ])
        expect(refresh).toHaveBeenCalledWith("sid-1");
      const commands = () =>
        (setters.setAllCommands as unknown as Mock).mock.calls.at(-1)?.[0] as {
          name: string;
          source?: string;
        }[];
      expect(commands().map((command) => command.name)).toContain("compact");
      const native = [
        { name: "rh-hygiene", description: "Native prompt", source: "prompt" },
        { name: "browse", description: "Browse", source: "rpc" },
      ];
      const workspace = {
        name: "rh-hygiene",
        description: "Workspace prompt",
        source: "agent-command",
      };
      const deliverNative = () =>
        send("response", { command: "get_commands", data: { commands: native } });
      const deliverWorkspace = () => send("workspaceCommands", { commands: [workspace] });
      for (const deliver of order === "native-first"
        ? [deliverNative, deliverWorkspace]
        : [deliverWorkspace, deliverNative]) {
        act(deliver);
        await flush();
      }
      expect(commands().map((command) => command.name)).toEqual(
        expect.arrayContaining(["browse", "compact", "rh-hygiene"]),
      );
      expect(commands().filter((command) => command.name === "rh-hygiene")).toEqual([workspace]);
    },
  );

  it.each(["prompt response", "runtime error"])(
    "settles a terminal %s exactly once",
    async (kind) => {
      const { dispatch, setters } = await observeDispatch();
      const message = "Provider refused the request";
      if (kind === "prompt response")
        emit("response", { command: "prompt", success: false, data: {}, error: { message } });
      else {
        emit("text", { delta: "running" });
        emit("compactionStart", { reason: "manual" });
        emit("error", { message });
      }
      expect(dispatch).toHaveBeenCalledWith(sessionError({ sessionId: "sid-1", message }));
      expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3 }));
      expect(mockFlushPendingGitSync).toHaveBeenCalledExactlyOnceWith({ sessionId: "sid-1" });
      expect(setters.setIsCompacting).toHaveBeenLastCalledWith(false);
      expect(setters.setCompactionLabel).toHaveBeenLastCalledWith(null);
    },
  );

  it.each([
    [
      "resume",
      true,
      {
        message: "Provider returned error",
        code: 429,
        metadata: { raw: "Rate-limited upstream." },
      },
      "Provider returned error (code 429): Rate-limited upstream.",
    ],
    [
      "get_available_models",
      false,
      { message: "model catalog retry scheduled" },
      "model catalog retry scheduled",
    ],
  ] as const)("does not settle on a %s diagnostic", async (command, running, error, expected) => {
    const { dispatch } = await observeDispatch();
    if (running) emit("text", { delta: "running" });
    emit("response", { command, success: false, error });
    expect(dispatch).toHaveBeenCalledWith(
      sessionDiagnostic({ sessionId: "sid-1", message: `${command}: ${expected}` }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: sessionError.type }));
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3 }));
    expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
  });

  it.each([
    "You have hit your ChatGPT usage limit (plus plan). Try again in ~2624 min.",
    "Provided authentication token is expired.",
    "An unfamiliar provider refused this attempt",
  ])(
    "projects assistant failure, deduplicates boundaries and settles once: %s",
    async (message) => {
      const store = await connectingHook("sid-1", "sid-2");
      const data = {
        role: "assistant",
        content: [{ type: "text", text: "partial answer" }],
        stopReason: "error",
        errorMessage: message,
        timestamp: 100,
      };
      act(() => {
        send("response", { command: "prompt", success: true });
        send("agentStart");
        send("messageEnd", { data });
        send("messageEnd", { data });
        send("agentEnd", { willRetry: false });
        handlers.messageEnd?.({ sessionId: "sid-2", data });
      });
      expect(sessionOf(store).isRunning).toBe(true);
      expect(sessionOf(store).error).toBe(message);
      expect(store.getState().piRpc.sessions["sid-2"].error).toBeNull();
      expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
      act(() => {
        send("done");
        send("status", { status: "idle" });
        send("response", { command: "get_state", success: true, data: { isStreaming: false } });
        send("done");
      });
      const session = sessionOf(store);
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

  it.each(["recovered", "exhausted"])(
    "retains failed attempts until retries are %s",
    async (outcome) => {
      const store = await connectingHook("sid-1");
      const session = () => sessionOf(store);
      emit("progress", { eventType: "extension_ui_request", message: "Extension refused" });
      expect(session().isRunning).toBe(false);
      act(() => {
        send("agentStart");
        for (const timestamp of [1, 2]) {
          send("messageEnd", {
            data: {
              role: "assistant",
              content: [],
              stopReason: "error",
              errorMessage: "Temporary refusal",
              timestamp,
            },
          });
          send("agentEnd", { willRetry: true });
          send("progress", {
            eventType: "auto_retry_start",
            message: "Temporary refusal",
            attempt: timestamp,
            maxAttempts: 3,
          });
        }
        send("response", { command: "prompt", success: false, error: "Cannot queue this prompt" });
      });
      expect(session().isRunning).toBe(true);
      expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
      act(() => {
        if (outcome === "recovered")
          send("messageEnd", {
            data: {
              role: "assistant",
              content: [{ type: "text", text: "Recovered" }],
              stopReason: "stop",
              timestamp: 3,
            },
          });
        else
          send("progress", {
            eventType: "auto_retry_failed",
            message: "Retry exhausted",
            attempt: 3,
          });
        send("done");
      });
      expect(
        session().activityLog.filter(
          (entry) => entry.type === "status" && entry.status === "error: Temporary refusal",
        ),
      ).toHaveLength(2);
      if (outcome === "exhausted") {
        expect(session()).toMatchObject({
          status: "error",
          error: expect.stringContaining("Retry exhausted"),
        });
        return;
      }
      expect(session()).toMatchObject({ status: "idle", error: null });
      const syncs = mockFlushPendingGitSync.mock.calls.length;
      store.dispatch(activityLoaded({ sessionId: "sid-1", entries: session().activityLog }));
      expect(session().error).toBeNull();
      expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(syncs);
    },
  );

  it("dispatches session, streaming, tool, file, question, done, and error events", async () => {
    const { dispatch, setters } = await observeDispatch();
    const sid = "sid-1";
    const tool = { id: "tool-1", name: "write", input: { path: "src/a.ts" } };
    const question = { id: "q-1", method: "select", title: "Pick", options: ["a"], message: "m" };
    act(() => {
      send("status", { status: "connected" });
      send("text", { delta: "hello" });
      send("thinking", { delta: "hmm" });
      send("thinkingEnd");
      send("messageEnd");
      send("toolUse", tool);
      send("toolCallUpdate", { ...tool, input: "partial" });
      send("toolResult", { toolUseId: "tool-1", content: "ok", isError: false });
      send("question", question);
      send("done");
      send("error", { message: "boom" });
      send("status", { status: "disconnected" });
    });
    await flush();
    expect(mockSyncOnStart).toHaveBeenCalledTimes(1);
    expect(mockFlushPendingGitSync.mock.calls).toEqual([[{ sessionId: sid }]]);
    for (const action of [
      sessionConnected(sid),
      turnRunning(sid),
      agentBusy({ sessionId: 3 }),
      textReceived({ sessionId: sid, delta: "hello" }),
      thinkingReceived({ sessionId: sid, delta: "hmm" }),
      thinkingEnded(sid),
      toolUseStarted({ sessionId: sid, ...tool }),
      toolCallUpdate({ sessionId: sid, ...tool, input: "partial" }),
      toolUseEnded({
        sessionId: sid,
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "write",
        filePath: "src/a.ts",
        diffPayload: undefined,
      }),
      {
        type: "harness/processGuidedTaskCreationEvidence",
        payload: {
          sessionId: 3,
          rpcSessionId: sid,
          toolName: "write",
          toolInput: tool.input,
          resultContent: "ok",
          isError: false,
        },
      },
      questionReceived({ sessionId: sid, ...question }),
      turnIdle(sid),
      agentIdle({ sessionId: 3 }),
      sessionError({ sessionId: sid, message: "boom" }),
      { type: "git/flushPendingGitSync", payload: { sessionId: sid } },
      sessionDisconnected(sid),
      harnessSessionEnded({ sessionId: 3 }),
      cockpitSessionRemoved(3),
    ])
      expect(dispatch).toHaveBeenCalledWith(action);
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
    expect(refreshPiRpcStats).toHaveBeenCalled();
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith(sid);
  });

  it.each([true, false])(
    "coalesces text, thinking, and tool arguments in order (focused=%s)",
    async (focused) => {
      vi.useFakeTimers();
      const focus = vi.spyOn(document, "hasFocus").mockReturnValue(focused);
      const requestFrame = vi.spyOn(window, "requestAnimationFrame");
      const { dispatch } = await observeDispatch();

      act(() => {
        send("text", { delta: "a" });
        send("text", { delta: "b" });
        send("text", { delta: "c" });
        send("thinking", { delta: "x" });
        send("thinking", { delta: "y" });
        send("toolCallUpdate", { id: "tool-1", name: "bash", input: '{"command"' });
        send("toolCallUpdate", { id: "tool-1", name: "bash", input: '{"command":"npm test"}' });
      });

      expect(dispatch).not.toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "abc" }));

      act(() => vi.advanceTimersByTime(20));
      if (focused) {
        expect(requestFrame).toHaveBeenCalled();
      } else {
        expect(requestFrame).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalledWith(
          toolCallUpdate({
            sessionId: "sid-1",
            id: "tool-1",
            name: "bash",
            input: '{"command":"npm test"}',
          }),
        );
        act(() => vi.advanceTimersByTime(230));
      }
      focus.mockRestore();
      requestFrame.mockRestore();
      const streams = [textReceived.type, thinkingReceived.type, toolCallUpdate.type];
      expect(
        dispatch.mock.calls.map(([action]) => action).filter((a) => streams.includes(a.type)),
      ).toEqual([
        textReceived({ sessionId: "sid-1", delta: "a" }),
        textReceived({ sessionId: "sid-1", delta: "bc" }),
        thinkingReceived({ sessionId: "sid-1", delta: "x" }),
        thinkingReceived({ sessionId: "sid-1", delta: "y" }),
        toolCallUpdate({ sessionId: "sid-1", id: "tool-1", name: "bash", input: '{"command"' }),
        toolCallUpdate({
          sessionId: "sid-1",
          id: "tool-1",
          name: "bash",
          input: '{"command":"npm test"}',
        }),
      ]);
    },
  );

  it.each(["agent end", "tool output", "message end then thinking"])(
    "keeps %s non-terminal",
    async (kind) => {
      vi.useFakeTimers();
      const { dispatch } = await observeDispatch();
      act(() => {
        if (kind === "agent end") {
          send("agentStart");
          send("agentEnd", { willRetry: false });
        } else if (kind === "tool output") {
          send("toolUse", { id: "tool-1", name: "bash", input: {} });
          send("toolOutputUpdate", {
            toolUseId: "tool-1",
            name: "bash",
            partialResult: { content: [{ type: "text", text: "line 1" }] },
          });
        } else {
          send("text", { delta: "first" });
          send("messageEnd");
          vi.advanceTimersByTime(1_000);
          send("thinking", { delta: "resumed" });
        }
        vi.advanceTimersByTime(10_000);
      });
      const expected = {
        "agent end": statusReceived({
          sessionId: "sid-1",
          status: "Pi low-level run ended; awaiting settlement",
          running: true,
        }),
        "tool output": toolOutputUpdated({
          sessionId: "sid-1",
          toolUseId: "tool-1",
          toolName: "bash",
          content: "line 1",
        }),
        "message end then thinking": thinkingReceived({ sessionId: "sid-1", delta: "resumed" }),
      }[kind]!;
      expect(dispatch).toHaveBeenCalledWith(expected);
      expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
      expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
      expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3 }));
    },
  );

  it("keeps repeated empty RPC envelopes quiet in Session while preserving diagnostics and output arrival", async () => {
    const store = await connectingHook("sid-1");
    const inspect = vi.fn();
    const feed = () => (
      <ActivityFeed activityLog={sessionOf(store).activityLog} isRunning onInspectTool={inspect} />
    );
    const { container, rerender } = render(feed());
    const update = (partialResult: unknown) => {
      emit("toolOutputUpdate", { toolUseId: "tool-empty", name: "custom_tool", partialResult });
      rerender(feed());
    };
    for (let i = 0; i < 3; i++) {
      update({ content: [] });
      expect(container.querySelector(".pi-tool-body")).toBeNull();
      expect(container.querySelector(".pi-entry-pre")).toBeNull();
      expect(container.textContent).toContain("custom_tool output");
    }
    const entry = sessionOf(store).activityLog.find(
      (item) => item.type === "tool-output-streaming",
    )!;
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
    emit("toolResult", { toolUseId: "tool-empty", content: '{"content":[]}', isError: false });
    rerender(feed());
    expect(container.querySelector(".pi-entry-pre")).toBeNull();
    fireEvent.click(container.querySelector("summary")!);
    expect(container.querySelector(".pi-entry-pre")?.textContent).toBe('{"content":[]}');
    expect(sessionOf(store).activityLog.some((item) => item.type === "tool-output-streaming")).toBe(
      false,
    );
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
      const store = await connectingHook("sid-1");
      emit("toolOutputUpdate", { toolUseId: "tool-1", name: "bash", partialResult });
      const activityLog = sessionOf(store).activityLog;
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
    const store = navigationStore("sid-1");
    const intent = {
      selection: store.getState().selection,
      tabs: store.getState().tabs,
      live: store.getState().harness.liveCockpitSessionId,
    };
    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, store.dispatch as never, makeSetters()),
    );
    await flush();
    act(() => {
      send("agentStart");
      send("text", { delta: "Complete answer" });
      vi.advanceTimersByTime(60_000);
    });
    expect(probePiRpcState).toHaveBeenCalledTimes(2);
    expect(sessionOf(store).isRunning).toBe(true);
    const idleReply = (responseId: string) =>
      send("response", {
        command: "get_state",
        responseId,
        success: true,
        data: { isStreaming: false, isCompacting: false, pendingMessageCount: 0 },
      });
    act(() => idleReply("probe-1"));
    expect(sessionOf(store).isRunning).toBe(true);
    act(() => {
      idleReply("probe-2");
      idleReply("probe-2");
    });
    expect(sessionOf(store).isRunning).toBe(false);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    act(() => {
      send("agentStart");
      vi.advanceTimersByTime(200_000);
    });
    expect(probePiRpcState).toHaveBeenCalledTimes(5);
    const stalled = sessionOf(store);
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
      send("response", { command: "abort", success: true, data: {} });
      send("agentStart");
      vi.advanceTimersByTime(30_000);
      idleReply("probe-5");
    });
    expect(sessionOf(store).isRunning).toBe(true);
    act(() => idleReply("probe-6"));
    expect(sessionOf(store).isRunning).toBe(false);
    expect({
      selection: store.getState().selection,
      tabs: store.getState().tabs,
      live: store.getState().harness.liveCockpitSessionId,
    }).toEqual(intent);
    unmount();
  });

  it.each([
    { name: "assistant final", role: "assistant", text: "partial final" },
    { name: "empty assistant", role: "assistant", text: "" },
    { name: "durable assistant", role: "assistant", text: "final from history", id: "msg-final-1" },
    { name: "operator echo", role: "user", text: "next prompt" },
  ])("routes $name message_end without settling", async ({ name, role, text, id }) => {
    const { dispatch } = await observeDispatch();
    if (name === "assistant final") emit("text", { delta: "partial" });
    emit("messageEnd", { data: { id, role, content: text ? [{ type: "text", text }] : [] } });
    if (role === "user")
      expect(dispatch).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: messageFinalized.type }),
      );
    else
      expect(dispatch).toHaveBeenCalledWith(
        messageFinalized({
          sessionId: "sid-1",
          text,
          thinking: "",
          appendIfMissing: true,
          ...(id ? { messageId: id } : {}),
        }),
      );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
    expect(refreshPiRpcStats).toHaveBeenCalledWith("sid-1");
  });

  it.each([
    { name: "active idle hint", start: true, done: false, status: "idle", settled: 0 },
    { name: "inactive idle hint", start: false, done: false, status: "idle", settled: 1 },
    { name: "idle hint after done", start: true, done: true, status: "idle", settled: 1 },
    { name: "disconnect", start: true, done: false, status: "disconnected", settled: 0 },
  ])(
    "routes $name with the correct settlement authority",
    async ({ start, done, status, settled }) => {
      const { dispatch } = await observeDispatch();
      if (start) {
        emit("text", { delta: "working" });
        expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
      }
      if (done) emit("done");
      emit("status", { status });
      for (const action of [turnIdle("sid-1"), agentIdle({ sessionId: 3 })]) {
        expect(dispatch.mock.calls.filter(([seen]) => seen.type === action.type)).toHaveLength(
          settled,
        );
      }
      if (status === "disconnected") {
        expect(dispatch).toHaveBeenCalledWith(sessionDisconnected("sid-1"));
        expect(dispatch).toHaveBeenCalledWith(harnessSessionEnded({ sessionId: 3 }));
      } else if (start) expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
    },
  );

  it.each([true, false])(
    "routes overflow compaction recovery (will retry: %s)",
    async (willRetry) => {
      const { dispatch, setters } = await observeDispatch();
      const overflow = "Codex error: context_length_exceeded";
      const errorMessage = willRetry ? undefined : "Context overflow recovery failed";
      act(() => {
        if (willRetry) send("error", { message: overflow, isContextOverflow: true });
        send("compactionStart", { reason: "overflow" });
        send("compactionEnd", {
          reason: "overflow",
          willRetry,
          errorMessage,
          result: willRetry ? { summary: "fixture" } : undefined,
        });
      });
      expect(dispatch).not.toHaveBeenCalledWith(
        sessionError({ sessionId: "sid-1", message: overflow }),
      );
      expect(dispatch).toHaveBeenCalledWith(
        compactionStarted({ sessionId: "sid-1", reason: "overflow" }),
      );
      expect(dispatch).toHaveBeenCalledWith(
        compactionEnded({
          sessionId: "sid-1",
          reason: "overflow",
          aborted: undefined,
          willRetry,
          errorMessage,
        }),
      );
      if (willRetry) {
        expect(setters.setCompactionLabel).toHaveBeenCalledWith(
          "Context overflow detected, Auto-compacting...",
        );
        expect(setters.setIsCompacting).toHaveBeenCalledWith(true);
      } else expect(setters.setCompactionLabel).toHaveBeenCalledWith(null);
      expect(setters.setIsCompacting).toHaveBeenLastCalledWith(false);
    },
  );

  it.each(["1", ""])(
    "retries turn-done Git sync only when native dev sync is enabled (%j)",
    async (enabled) => {
      vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", enabled);
      vi.useFakeTimers();
      await observeDispatch(null);
      act(() => {
        send("status", { status: "connected" });
        send("done");
      });
      expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(enabled ? 1 : 0);
      act(() => vi.advanceTimersByTime(149));
      expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(enabled ? 1 : 0);
      act(() => vi.advanceTimersByTime(51));
      await flush();
      expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(enabled ? 2 : 0);
      if (enabled) expect(mockFlushPendingGitSync).toHaveBeenCalledWith({ sessionId: "sid-1" });
      else expect(mockSyncOnStart).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["edit", { path: "src/a.ts" }, { before: "const value = 8;", after: "const value = 9;" }],
    [
      "write",
      { path: "src/new.ts", content: "export const created = true;\n" },
      {
        before: "",
        after: "export const created = true;\n",
        source: "pi-rpc",
        toolCallId: "write-1",
        toolName: "write",
        hunks: [],
      },
    ],
  ] as const)(
    "carries a %s result diff, including an empty previous file",
    async (name, input, diffPayload) => {
      const dispatch = makeDispatch();
      renderHook(() => usePiRpcEvents("sid-1", 7, dispatch as never, makeSetters(), "/ws"));
      await flush();
      const id = `${name}-1`;
      emit(name === "edit" ? "toolUse" : "toolCallUpdate", {
        id,
        name,
        input: name === "edit" ? input : JSON.stringify(input),
      });
      emit("toolResult", {
        cockpitSessionId: 7,
        toolUseId: id,
        content: "ok",
        isError: false,
        diffPayload,
      });
      await flush();
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          type: toolUseEnded.type,
          payload: expect.objectContaining({
            toolUseId: id,
            toolName: name,
            filePath: input.path,
            diffPayload,
          }),
        }),
      );
    },
  );

  it.each([
    ["fetch failed", false, "Pi git sync failed: fetch failed"],
    [
      "fatal: Unable to create '/ws/.git/index.lock': File exists.",
      true,
      expect.stringContaining(".git/index.lock"),
    ],
  ])("routes start sync failure %s to the toolbar", async (error, retryable, message) => {
    mockSyncOnStart.mockRejectedValue(new Error(error));
    const { dispatch } = await observeDispatch(null);
    emit("status", { status: "connected" });
    await flush();
    expect(dispatch).toHaveBeenCalledWith(
      gitSyncDiagnosticSet({
        source: "pi-start",
        severity: "error",
        message,
        retryable,
        updatedAt: expect.any(Number),
      }),
    );
  });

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
        usePiRpcEvents("sid-1", null, store.dispatch as never, setters, workspaceRoot),
      { initialProps: { workspaceRoot: "/ws" } },
    );
    await flush();
    emit("status", { status: "connected" });
    expect(mockSyncOnStart).toHaveBeenCalledTimes(1);
    if (disposal === "unmount") unmount();
    else {
      rerender({ workspaceRoot: "/new-workspace" });
      await flush();
    }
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

  it.each(["registered", "late"])("releases %s listeners on unmount", async (kind) => {
    const late = vi.fn();
    let resolve!: (unlisten: () => void) => void;
    if (kind === "late")
      vi.mocked(onPiRpcResponse).mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      );
    const view = renderHook(() =>
      usePiRpcEvents("sid-1", null, makeDispatch() as never, makeSetters()),
    );
    if (kind === "registered") await flush();
    view.unmount();
    if (kind === "registered") return expect(unlisten).toHaveBeenCalled();
    resolve(late);
    await flush();
    expect(late).toHaveBeenCalledOnce();
  });
});
