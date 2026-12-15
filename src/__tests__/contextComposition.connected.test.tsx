import { act, render, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { useAppSelector } from "../store/hooks";
import { selectLivePiRpcSessionId } from "../store/selectors/harnessSelectors";
import { useContextComposition } from "../features/session-interaction/hooks/useContextComposition";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionStatusSnapshotUpdated,
  sessionPathUpdated,
  sessionRemoved,
  contextCompositionReceived,
} from "../features/session-interaction/state/piRpcSlice";
import { estimateContext } from "../shared/contextComposition";

const transport = vi.hoisted(() => ({
  send: vi.fn<(sessionId: string, command: string, id: string) => Promise<void>>(),
  handlers: new Map<string, Set<{ sid: string; callback: (payload: unknown) => void }>>(),
}));
vi.mock("../services/piRpcRefresh", () => ({ sendPiContextRead: transport.send }));
vi.mock("../services/piRpcEvents", () => {
  const names = [
    "Response",
    "AgentStart",
    "Text",
    "Thinking",
    "ToolUse",
    "MessageEnd",
    "ToolResult",
    "Done",
    "CompactionStart",
    "CompactionEnd",
    "Error",
  ];
  return Object.fromEntries(
    names.map((name) => [
      `onPiRpc${name}`,
      async (callback: (payload: unknown) => void, sid: string) => {
        const group = transport.handlers.get(name) ?? new Set();
        transport.handlers.set(name, group);
        const registration = { sid, callback };
        group.add(registration);
        return () => group.delete(registration);
      },
    ]),
  );
});
function emit(name: string, sid: string, payload: Record<string, unknown> = {}) {
  for (const handler of [...(transport.handlers.get(name) ?? [])]) {
    if (handler.sid === sid) handler.callback({ sessionId: sid, ...payload });
  }
}
function Consumer({ visible = true }: { visible?: boolean }) {
  const sid = useAppSelector(selectLivePiRpcSessionId);
  const sample = useContextComposition(sid, visible);
  return <CockpitCallStatistics cost={1.59} contextComposition={sample} />;
}
function connect(store: ReturnType<typeof createTestStore>, sid: string) {
  store.dispatch(sessionConnecting(sid));
  store.dispatch(sessionConnected(sid));
  store.dispatch(sessionPathUpdated({ sessionId: sid, sessionPath: `/fixture/${sid}` }));
  store.dispatch(
    sessionStatusSnapshotUpdated({
      sessionId: sid,
      currentModel: "fixture/model",
      contextWindow: 100000,
      contextPct: 42,
    }),
  );
}
async function tick() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(150);
  });
}
function complete(sid: string, occupied = 25000) {
  const state = {
    sessionId: sid,
    sessionFile: `/fixture/${sid}`,
    model: { provider: "fixture", id: "model", contextWindow: 100000 },
    messageCount: 1,
  };
  const latest = (command: string) =>
    transport.send.mock.calls.filter((call) => call[0] === sid && call[1] === command).at(-1)![2];
  emit("Response", sid, { command: "get_state", responseId: latest("get_state"), data: state });
  emit("Response", sid, {
    command: "get_messages",
    responseId: latest("get_messages"),
    data: {
      messages: [
        { role: "system", content: "fixture", toolsAdded: [] },
        {
          role: "toolResult",
          toolName: "read",
          content: [{ type: "text", text: "skill returned text" }],
        },
      ],
    },
  });
  emit("Response", sid, {
    command: "get_session_stats",
    responseId: latest("get_session_stats"),
    data: {
      sessionId: sid,
      sessionFile: `/fixture/${sid}`,
      contextUsage: { tokens: occupied, contextWindow: 100000 },
    },
  });
  emit("Response", sid, { command: "get_state", responseId: latest("get_state"), data: state });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  transport.send.mockReset().mockResolvedValue();
  transport.handlers.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("selected-session context data and presentation", () => {
  it("follows Cockpit identity, not Sidebar; refreshes boundaries without changing navigation or status retention", async () => {
    const store = createTestStore();
    connect(store, "A");
    connect(store, "B");
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: "/fixture/sidebar-unrelated-task" },
    });
    for (const [id, sid] of [
      [1, "A"],
      [2, "B"],
    ] as const)
      store.dispatch({
        type: "harness/piRpcSessionRegistered",
        payload: { cockpitSessionId: id, rpcSessionId: sid },
      });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });
    const navigation = { selection: store.getState().selection, ui: store.getState().uiPrefs };
    const view = render(
      <Provider stabilityCheck="always" store={store}>
        <Consumer />
      </Provider>,
    );
    await tick();
    act(() => complete("A"));
    const widget = screen.getByRole("region", { name: "Context composition" });
    expect(widget).toHaveTextContent("25.0%");
    expect(within(widget).getByText("Free").parentElement).toHaveTextContent("75.0%");
    expect(screen.getByRole("region", { name: "Session call statistics" })).toHaveTextContent(
      "$1.59",
    );
    expect(store.getState().piRpc.sessions.A.contextPct).toBe(42);
    expect(store.getState().selection).toEqual(navigation.selection);
    expect(store.getState().uiPrefs).toEqual(navigation.ui);
    const accepted = store.getState().piRpc.sessions.A.contextComposition;
    act(() => {
      for (let i = 0; i < 20; i++) emit("Text", "A");
    });
    expect(store.getState().piRpc.sessions.A.contextComposition).toEqual({
      ...accepted,
      state: "stale",
      reason: "context-changed",
    });
    expect(widget).toHaveAccessibleDescription(/Stale/);
    expect(widget.querySelector("header")).toBeNull();
    expect(widget).toHaveTextContent("75.0%");
    expect(transport.send).toHaveBeenCalledTimes(4);
    act(() => {
      emit("ToolResult", "A");
      emit("Done", "A");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    act(() => complete("A", 50000));
    expect(widget).toHaveTextContent("50.0%");
    expect(within(widget).getByText("100K")).toBeVisible();
    act(() => store.dispatch({ type: "harness/liveSessionChanged", payload: 2 }));
    await tick();
    expect(widget).not.toHaveTextContent("50.0%");
    expect(within(widget).queryByText("100K")).not.toBeInTheDocument();
    act(() => complete("B", 10000));
    expect(widget).toHaveTextContent("10.0%");
    expect(within(widget).getByText("100K")).toBeVisible();
    expect(store.getState().piRpc.sessions.A.contextComposition?.state).toBe("stale");
    view.unmount();
    expect([...transport.handlers.values()].reduce((sum, handlers) => sum + handlers.size, 0)).toBe(
      0,
    );
  });
  it("retains the accepted sample through refresh, failure, timeout, null compaction usage and recovery", async () => {
    const store = createTestStore();
    connect(store, "A");
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: { cockpitSessionId: 1, rpcSessionId: "A" },
    });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });
    const view = render(
      <Provider stabilityCheck="always" store={store}>
        <Consumer />
      </Provider>,
    );
    await tick();
    act(() => complete("A"));
    const accepted = store.getState().piRpc.sessions.A.contextComposition;
    const sampledAt = accepted?.sampledAt;
    const widget = screen.getByRole("region", { name: "Context composition" });
    const advance = async () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    const latest = (command: string) =>
      transport.send.mock.calls.filter((c) => c[1] === command).at(-1)![2];
    act(() => emit("ToolResult", "A"));
    await advance();
    expect(widget).toHaveAccessibleDescription(/Updating/);
    expect(widget.querySelector("header")).toBeNull();
    expect(within(widget).queryByLabelText(/^Context freshness:/)).toBeNull();
    expect(store.getState().piRpc.sessions.A.contextComposition).toEqual({
      ...accepted,
      state: "updating",
      reason: "reading-current-context",
    });
    expect(transport.send).toHaveBeenCalledTimes(5);
    expect(widget).toHaveTextContent("25.0%");
    act(() =>
      emit("Response", "A", {
        command: "get_state",
        responseId: latest("get_state"),
        success: false,
      }),
    );
    expect(within(widget).getByLabelText("Context freshness: Read unavailable")).toBeVisible();
    expect(widget.querySelector("header")).not.toHaveTextContent("Stale");
    expect(widget).toHaveAccessibleDescription(/Stale · read unavailable/);
    expect(widget).toHaveTextContent("75.0%");
    act(() => emit("Done", "A"));
    await advance();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(store.getState().piRpc.sessions.A.contextComposition?.reason).toBe("snapshot-timeout");
    expect(widget).toHaveTextContent("25.0%");
    act(() => emit("CompactionEnd", "A"));
    await advance();
    act(() => {
      emit("Response", "A", {
        command: "get_state",
        responseId: latest("get_state"),
        data: {
          sessionId: "A",
          sessionFile: "/fixture/A",
          model: { provider: "fixture", id: "model", contextWindow: 100000 },
          messageCount: 2,
        },
      });
      emit("Response", "A", {
        command: "get_session_stats",
        responseId: latest("get_session_stats"),
        data: {
          sessionId: "A",
          sessionFile: "/fixture/A",
          contextUsage: { tokens: null, contextWindow: 100000 },
        },
      });
    });
    expect(widget).toHaveTextContent("75.0%");
    expect(store.getState().piRpc.sessions.A.contextComposition?.sampledAt).toBe(sampledAt);
    act(() => emit("Done", "A"));
    await advance();
    act(() => complete("A", 10000));
    expect(widget).toHaveTextContent("10.0%");
    expect(store.getState().piRpc.sessions.A.contextComposition?.sampledAt).not.toBe(sampledAt);
    view.rerender(
      <Provider stabilityCheck="always" store={store}>
        <Consumer visible={false} />
      </Provider>,
    );
    expect(widget).toHaveTextContent("10.0%");
    expect(widget).toHaveAccessibleDescription(/Stale/);
    expect(widget.querySelector("header")).toBeNull();
    expect(store.getState().piRpc.sessions.A.contextComposition?.state).toBe("stale");
    view.rerender(
      <Provider stabilityCheck="always" store={store}>
        <Consumer />
      </Provider>,
    );
    await tick();
    expect(widget).toHaveTextContent("10.0%");
    view.unmount();
  });
  it("does not fetch hidden context from ordinary background state observations", async () => {
    const store = createTestStore();
    connect(store, "A");
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: { cockpitSessionId: 1, rpcSessionId: "A" },
    });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });
    const view = render(
      <Provider stabilityCheck="always" store={store}>
        <Consumer />
      </Provider>,
    );
    await tick();
    act(() => complete("A"));
    expect(transport.send).toHaveBeenCalledTimes(4);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      emit("Response", "A", {
        command: "get_state",
        responseId: "background",
        data: {
          sessionId: "A",
          sessionFile: "/fixture/A",
          model: { provider: "fixture", id: "model", contextWindow: 100000 },
          messageCount: 3,
        },
      });
      emit("Done", "A");
    });
    await tick();
    expect(transport.send).toHaveBeenCalledTimes(4);
    const widget = screen.getByRole("region", { name: "Context composition" });
    expect(widget).toHaveAccessibleDescription(/Stale/);
    expect(widget.querySelector("header")).toBeNull();
    expect(store.getState().piRpc.sessions.A.contextComposition?.state).toBe("stale");
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(transport.send).toHaveBeenCalledTimes(5);
    view.unmount();
  });

  it("disposes late listeners/reads on hide, model switch, reconnect and removal", async () => {
    const store = createTestStore();
    connect(store, "A");
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: { cockpitSessionId: 1, rpcSessionId: "A" },
    });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });
    const view = render(
      <Provider stabilityCheck="always" store={store}>
        <Consumer />
      </Provider>,
    );
    await tick();
    act(() => complete("A"));
    view.rerender(
      <Provider stabilityCheck="always" store={store}>
        <Consumer visible={false} />
      </Provider>,
    );
    expect(store.getState().piRpc.sessions.A.contextComposition?.state).toBe("stale");
    const count = transport.send.mock.calls.length;
    await tick();
    expect(transport.send).toHaveBeenCalledTimes(count);
    view.rerender(
      <Provider stabilityCheck="always" store={store}>
        <Consumer />
      </Provider>,
    );
    await tick();
    act(() =>
      store.dispatch(
        sessionStatusSnapshotUpdated({
          sessionId: "A",
          currentModel: "fixture/new",
          contextWindow: 200000,
        }),
      ),
    );
    const widget = screen.getByRole("region", { name: "Context composition" });
    expect(widget).not.toHaveTextContent("25.0%");
    expect(within(widget).queryByText("100K")).not.toBeInTheDocument();
    act(() => {
      store.dispatch(sessionDisconnected("A"));
      store.dispatch(sessionRemoved("A"));
    });
    await tick();
    expect(screen.getByRole("region", { name: "Context composition" })).toHaveTextContent(
      "Unavailable",
    );
    expect(store.getState().piRpc.sessions.A).toBeUndefined();
    view.unmount();
  });
  it("retains only validated aggregates and sampling time across lifecycle/failure, then accepts decreases and zero", () => {
    const store = createTestStore();
    connect(store, "A");
    const s = store.getState().piRpc.sessions.A;
    const scope = {
      sessionId: "A",
      connectionGeneration: s.connectionGeneration,
      contextGeneration: s.contextGeneration,
    };
    const accepted = {
      state: "known" as const,
      capacity: 100000,
      occupied: 25000,
      sampledAt: 1234,
      estimate: estimateContext([]),
    };
    const receive = (value: Parameters<typeof contextCompositionReceived>[0]["value"]) =>
      store.dispatch(contextCompositionReceived({ ...scope, value }));
    receive(accepted);
    for (const state of ["stale", "updating", "unavailable"] as const) {
      receive({ state, reason: "synthetic-failure", occupied: 99999, sampledAt: 9999 });
      expect(store.getState().piRpc.sessions.A.contextComposition).toMatchObject({
        ...accepted,
        state,
      });
    }
    receive({ ...accepted, occupied: -1 });
    expect(store.getState().piRpc.sessions.A.contextComposition).toMatchObject({
      occupied: 25000,
      sampledAt: 1234,
      state: "unavailable",
    });
    for (const occupied of [10000, 0]) {
      receive({ ...accepted, occupied, sampledAt: 2345 });
      expect(store.getState().piRpc.sessions.A.contextComposition).toMatchObject({
        occupied,
        sampledAt: 2345,
        state: "known",
      });
    }
  });
  it("Redux rejects model/path and reconnect ABA, removed sessions and foreign capacity; keeps only aggregates", () => {
    const store = createTestStore();
    connect(store, "A");
    const capture = () => {
      const s = store.getState().piRpc.sessions.A;
      return {
        sessionId: "A",
        connectionGeneration: s.connectionGeneration,
        contextGeneration: s.contextGeneration,
      };
    };
    const old = capture();
    const value = {
      state: "known" as const,
      capacity: 100000,
      occupied: 25000,
      estimate: estimateContext([{ role: "user", content: "private transcript" }]),
    };
    store.dispatch(contextCompositionReceived({ ...old, value }));
    expect(JSON.stringify(store.getState().piRpc.sessions.A.contextComposition)).not.toContain(
      "private transcript",
    );
    for (const currentModel of ["fixture/new", "fixture/model"])
      store.dispatch(
        sessionStatusSnapshotUpdated({ sessionId: "A", currentModel, contextWindow: 100000 }),
      );
    store.dispatch(contextCompositionReceived({ ...old, value }));
    expect(store.getState().piRpc.sessions.A.contextComposition).toBeUndefined();
    const path = capture();
    for (const sessionPath of ["/fixture/B", "/fixture/A"])
      store.dispatch(sessionPathUpdated({ sessionId: "A", sessionPath }));
    store.dispatch(contextCompositionReceived({ ...path, value }));
    expect(store.getState().piRpc.sessions.A.contextComposition).toBeUndefined();
    const connection = capture();
    connect(store, "A");
    store.dispatch(contextCompositionReceived({ ...connection, value }));
    store.dispatch(
      contextCompositionReceived({ ...capture(), value: { ...value, capacity: 200000 } }),
    );
    expect(store.getState().piRpc.sessions.A.contextComposition).toBeUndefined();
    const removed = capture();
    store.dispatch(sessionRemoved("A"));
    store.dispatch(contextCompositionReceived({ ...removed, value }));
    expect(store.getState().piRpc.sessions.A).toBeUndefined();
  });
});
