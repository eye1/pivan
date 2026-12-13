import { act, fireEvent, screen } from "@testing-library/react";
import { useSelector } from "react-redux";
import { expect, it, vi } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { SessionIndicatorSet } from "../features/session-interaction/ui/SessionIndicatorSet";
import {
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
} from "../features/session-interaction/state/piRpcSelectors";
import { sessionStatusEvents } from "../features/session-interaction/state/panelSessionStatus";
import {
  sessionConnecting,
  sessionStatusSnapshotUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { usePiRpcEvents, type PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import type { AppDispatch, RootState } from "../store/store";
import { createTestStore, renderWithProviders } from "./test-utils";
import { fakePiBridge, piEventSetters } from "./factories/piEventBridge";

vi.mock("../services/nativeTransport", () => ({ invoke: vi.fn(), listen: vi.fn() }));

function Session({
  sessionId,
  dispatch,
  setters,
  inspect,
}: {
  sessionId: string;
  dispatch: AppDispatch;
  setters: PiRpcEventSetters;
  inspect: (id: string) => void;
}) {
  usePiRpcEvents(sessionId, null, dispatch, setters);
  const snapshot = useSelector((state: RootState) =>
    selectPiSessionStatusSnapshotForSession(state, sessionId),
  );
  const activityLog = useSelector((state: RootState) =>
    selectPiRpcActivityLogForSession(state, sessionId),
  );
  const isRunning = useSelector(
    (state: RootState) => state.piRpc.sessions[sessionId]?.isRunning ?? false,
  );
  return (
    <>
      <ActivityFeed activityLog={activityLog} isRunning={isRunning} onInspectTool={inspect} />
      <CockpitCallStatistics cost={snapshot.sessionCost} usage={snapshot.sessionUsage} />
      <SessionIndicatorSet
        {...snapshot}
        elapsed={null}
        onOpenModelPicker={() => {}}
        onOpenThinkingPicker={() => {}}
      />
    </>
  );
}

it("shows the live turn, result, and usage in Session without navigating", async () => {
  const bridge = fakePiBridge();
  const store = createTestStore();
  const { dispatch, getState } = store;
  for (const id of ["sid", "other"]) dispatch(sessionConnecting(id));
  dispatch(
    sessionStatusSnapshotUpdated({ sessionId: "other", contextPct: 73, contextWindow: 500000 }),
  );
  const before = getState();
  const inspect = vi.fn();
  const first = { ...piEventSetters(), ...sessionStatusEvents(dispatch, "sid") };
  const other = { ...piEventSetters(), ...sessionStatusEvents(dispatch, "other") };
  const view = renderWithProviders(
    <Session sessionId="sid" dispatch={dispatch} setters={first} inspect={inspect} />,
    { store },
  );
  await act(async () => {});
  const origin = { sessionId: "sid" };
  const identity = { sessionId: "pi-A", sessionFile: "/A.jsonl" };
  const response = (command: string, data: unknown, responseId?: string) =>
    bridge.emit("response", { ...origin, command, success: true, data, responseId });
  const stats = (percent: number, responseId?: string) =>
    response(
      "get_session_stats",
      {
        ...identity,
        cost: 0.06,
        tokens: { input: 100, cacheWrite: 100, cacheRead: 800, output: 9999 },
        contextUsage: { percent },
      },
      responseId,
    );
  const metric = (label: string) => screen.getByText(label).nextElementSibling;
  const bar = () => screen.getByRole("progressbar", { name: "Context used" });
  act(() => stats(99));
  expect(metric("Cache hit")).toHaveTextContent("—");
  act(() => {
    bridge.emit("status", { ...origin, status: "connected" });
    response("get_state", {
      ...identity,
      model: { provider: "p", id: "A", contextWindow: 500000 },
    });
    bridge.emit("agent-start", origin);
    bridge.emit("text", { ...origin, delta: "Streamed answer" });
    bridge.emit("thinking", { ...origin, delta: "Streamed reasoning" });
    bridge.emit("tool-output-update", {
      ...origin,
      toolUseId: "tool",
      name: "custom_tool",
      partialResult: { content: [] },
    });
    stats(42);
  });
  expect(screen.getByText("Streamed answer")).toBeVisible();
  expect(metric("Cost")).toHaveTextContent("$0.06");
  expect(metric("Cache hit")).toHaveTextContent("80.0%");
  expect(bar()).toHaveAttribute("aria-valuenow", "42");
  expect(getState().piRpc.sessions.sid.isRunning).toBe(true);
  expect(view.container.querySelector(".pi-tool-body")).toBeNull();
  expect(screen.getByText("custom_tool output")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /inspect tool call in AI Trace/i }));
  expect(inspect).toHaveBeenCalledWith("tool");
  act(() => {
    bridge.emit("tool-output-update", {
      ...origin,
      toolUseId: "tool",
      name: "custom_tool",
      partialResult: "meaningful output",
    });
    bridge.emit("tool-output-update", {
      ...origin,
      toolUseId: "tool",
      name: "custom_tool",
      partialResult: { content: [] },
    });
  });
  expect(screen.getByText("meaningful output")).toBeVisible();
  act(() => {
    bridge.emit("tool-result", {
      ...origin,
      toolUseId: "tool",
      content: '{"content":[]}',
      isError: false,
    });
    bridge.emit("message-end", {
      ...origin,
      data: {
        id: "final-1",
        role: "assistant",
        content: [{ type: "text", text: "Complete answer" }],
      },
    });
    bridge.emit("agent-end", origin);
  });
  expect(getState().piRpc.sessions.sid.isRunning).toBe(true);
  expect(screen.queryByText("meaningful output")).not.toBeInTheDocument();
  const result = screen.getByText("Tool result").closest("summary");
  if (!result) throw new Error("Missing result disclosure");
  fireEvent.click(result);
  expect(screen.getByText('{"content":[]}')).toBeVisible();
  expect(screen.getByText("Complete answer")).toBeVisible();
  act(() => {
    bridge.emit("done", origin);
    bridge.emit("done", origin);
    bridge.emit("status", { ...origin, status: "idle" });
  });
  expect(getState().piRpc.sessions.sid.isRunning).toBe(false);
  act(() => {
    bridge.emit("compaction-start", { ...origin, reason: "manual", recoverySequence: 1 });
    bridge.emit("compaction-end", {
      ...origin,
      reason: "manual",
      recoverySequence: 2,
      result: { summary: "replacement" },
    });
    stats(99);
  });
  expect(bar()).toHaveTextContent("? · 500K");
  expect(bar()).not.toHaveAttribute("aria-valuenow");
  expect(bar().querySelector(".pi-context-fill")).toBeNull();
  act(() => stats(17, "context-usage-999"));
  expect(bar()).toHaveAttribute("aria-valuenow", "17");
  expect(bar().querySelector(".pi-context-fill")).toHaveStyle({ width: "17%" });
  const settled = getState().piRpc.sessions.sid;
  const retained = bridge.listeners.get("pi-rpc:response");
  view.rerender(
    <Session sessionId="other" dispatch={dispatch} setters={other} inspect={inspect} />,
  );
  await act(async () => {});
  act(() =>
    retained?.({
      event: "pi-rpc:response",
      id: 1,
      payload: {
        ...origin,
        command: "get_session_stats",
        success: true,
        data: { ...identity, cost: 99 },
      },
    }),
  );
  expect(getState().piRpc.sessions.sid).toBe(settled);
  expect(screen.queryByText("Complete answer")).not.toBeInTheDocument();
  expect(bar()).toHaveAttribute("aria-valuenow", "73");
  expect(getState().selection).toBe(before.selection);
  expect(getState().tabs).toBe(before.tabs);
  expect(getState().harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
});
