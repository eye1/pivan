import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { projectSessionTiming, transitionSessionTiming } from "../shared/piSessionTiming";
import {
  piRpcSlice,
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  sessionRemoved,
  sessionPathUpdated,
  turnRunning,
  turnIdle,
  turnAborted,
  responsePhaseChanged,
  textReceived,
  thinkingReceived,
  toolCallUpdate,
  toolOutputUpdated,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
  questionAnswered,
  compactionStarted,
  compactionEnded,
  clearActivity,
  activityLoaded,
  responseMeasurementReceived,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiSessionTimingForSession } from "../features/session-interaction/state/piRpcSelectors";
import { createTestStore } from "./factories/store";
import { measurementFixture } from "./factories/piResponseMeasurement";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function session() {
  let now = 1000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const store = createTestStore();
  store.dispatch(sessionConnecting("a"));
  store.dispatch(sessionConnected("a"));
  return {
    store,
    at: (time: number) => {
      now = time;
    },
    timing: () => selectPiSessionTimingForSession(store.getState(), "a"),
    totals: () => projectSessionTiming(selectPiSessionTimingForSession(store.getState(), "a"), now),
  };
}

describe("exclusive current-connection timing", () => {
  it("settles supplied boundaries once, projects without mutation, and rejects invalid clocks", () => {
    const idle = transitionSessionTiming(undefined, "idle", 1000)!;
    const wait = transitionSessionTiming(idle, "wait", 2000)!;
    expect(transitionSessionTiming(wait, "wait", 3000)).toBe(wait);
    expect(projectSessionTiming(wait, 4000)).toEqual({
      idle: 1000,
      wait: 2000,
      stream: 0,
      tool: 0,
    });
    expect(wait.totals.wait).toBe(0);
    expect(transitionSessionTiming(wait, "tool", NaN)).toBe(wait);
    expect(transitionSessionTiming(undefined, "tool", Infinity)).toBeUndefined();
    const backwards = transitionSessionTiming(wait, "stream", 500)!;
    expect(backwards.phase).toBeNull();
    expect(projectSessionTiming(backwards, 9000)).toEqual(wait.totals);
    expect(projectSessionTiming(wait, 1500)).toEqual(wait.totals);
    expect(projectSessionTiming(null, 4000)).toBeNull();
  });

  it("counts all four categories, stream silence and overlapping tools as an exclusive wall-clock union", () => {
    const { store, at, totals, timing } = session();
    at(2000);
    store.dispatch(turnRunning("a"));
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    at(3000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "output" }));
    store.dispatch(textReceived({ sessionId: "a", delta: "" }));
    expect(timing()?.phase).toBe("wait");
    at(4000);
    store.dispatch(thinkingReceived({ sessionId: "a", delta: "visible" }));
    at(6000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    expect(timing()?.phase).toBe("stream");
    at(7000);
    store.dispatch(toolCallUpdate({ sessionId: "a", id: "one", name: "bash", input: "args" }));
    at(8000);
    store.dispatch(toolUseStarted({ sessionId: "a", id: "one", name: "bash", input: {} }));
    at(9000);
    store.dispatch(toolUseStarted({ sessionId: "a", id: "two", name: "read", input: {} }));
    at(10000);
    store.dispatch(toolUseStarted({ sessionId: "a", id: "one", name: "bash", input: {} }));
    store.dispatch(questionReceived({ sessionId: "a", id: "q", method: "confirm" }));
    expect(timing()?.phase).toBe("tool");
    at(11000);
    store.dispatch(
      toolUseEnded({ sessionId: "a", toolUseId: "one", content: "ok", isError: false }),
    );
    expect(timing()?.phase).toBe("tool");
    at(12000);
    store.dispatch(
      toolUseEnded({ sessionId: "a", toolUseId: "two", content: "ok", isError: false }),
    );
    expect(timing()?.phase).toBe("idle");
    store.dispatch(toolUseStarted({ sessionId: "a", id: "one", name: "bash", input: {} }));
    store.dispatch(
      toolUseEnded({ sessionId: "a", toolUseId: "two", content: "again", isError: false }),
    );
    at(14000);
    store.dispatch(questionAnswered({ sessionId: "a", id: "q" }));
    at(15000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "paused", timingWait: true }));
    at(16000);
    store.dispatch(compactionStarted({ sessionId: "a", reason: "auto" }));
    at(18000);
    store.dispatch(compactionEnded({ sessionId: "a", reason: "auto", willRetry: true }));
    at(19000);
    store.dispatch(textReceived({ sessionId: "a", delta: "end" }));
    at(20000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "ended" }));
    at(21000);
    store.dispatch(turnIdle("a"));
    at(22000);
    store.dispatch(turnIdle("a"));
    expect(totals()).toEqual({ idle: 4000, wait: 8000, stream: 5000, tool: 4000 });
    expect(Object.values(totals()!).reduce((sum, value) => sum + value, 0)).toBe(21000);
  });

  it("does not infer phases from unknown runs, empty preparation, output-only tools or history", () => {
    const { store, at, timing, totals } = session();
    at(2000);
    store.dispatch(turnRunning("a"));
    at(3000);
    store.dispatch(toolCallUpdate({ sessionId: "a", id: "empty", name: "bash", input: "" }));
    store.dispatch(toolOutputUpdated({ sessionId: "a", toolUseId: "output", content: "partial" }));
    expect(timing()?.phase).toBeNull();
    at(4000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    at(5000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "paused" }));
    at(7000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "ended" }));
    expect(timing()?.phase).toBeNull();
    const saved = timing();
    store.dispatch(clearActivity("a"));
    store.dispatch(
      activityLoaded({ sessionId: "a", entries: [{ type: "text", delta: "old", ts: 0 }] }),
    );
    expect(timing()).toBe(saved);
    expect(totals()).toEqual({ idle: 1000, wait: 1000, stream: 0, tool: 0 });
  });

  it("freezes terminal/disconnect once, preserves initial path association and resets identity/reconnect", () => {
    const { store, at, timing, totals } = session();
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/one" }));
    expect(timing()?.phase).toBe("idle");
    at(2000);
    store.dispatch(turnRunning("a"));
    store.dispatch(toolUseStarted({ sessionId: "a", id: "one", name: "bash", input: {} }));
    at(4000);
    store.dispatch(sessionError({ sessionId: "a", message: "failed" }));
    at(6000);
    store.dispatch(sessionError({ sessionId: "a", message: "failed" }));
    expect(totals()).toEqual({ idle: 1000, wait: 0, stream: 0, tool: 2000 });
    expect(timing()?.phase).toBeNull();
    store.dispatch(sessionDisconnected("a"));
    at(10000);
    store.dispatch(sessionConnected("a"));
    expect(timing()?.totals).toEqual({ idle: 0, wait: 0, stream: 0, tool: 0 });
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/two" }));
    expect(timing()).toBeNull();
    store.dispatch(sessionConnecting("a"));
    store.dispatch(sessionConnected("a"));
    at(11000);
    store.dispatch(turnRunning("a"));
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    at(12000);
    store.dispatch(turnAborted("a"));
    at(14000);
    store.dispatch(turnAborted("a"));
    expect(totals()).toEqual({ idle: 2000, wait: 1000, stream: 0, tool: 0 });
    store.dispatch(sessionRemoved("a"));
    expect(timing()).toBeNull();
  });

  it("accepts validated native first-output facts, rejects stale observations and isolates sessions", () => {
    const { store, at, timing } = session();
    store.dispatch(turnRunning("a"));
    const publish = (sequence: number, phase: "waiting" | "streaming", receivedAt: number) =>
      store.dispatch(
        responseMeasurementReceived({
          sessionId: "a",
          measurement: measurementFixture({
            sequence,
            phase,
            firstMs: phase === "streaming" ? 100 : null,
          }),
          receivedAt,
        }),
      );
    at(2000);
    publish(1, "waiting", 2000);
    at(3000);
    publish(2, "streaming", 3000);
    const observed = timing();
    publish(1, "waiting", 4000);
    expect(timing()).toBe(observed);
    store.dispatch(sessionConnecting("b"));
    store.dispatch(sessionConnected("b"));
    store.dispatch(turnRunning("b"));
    store.dispatch(responsePhaseChanged({ sessionId: "b", phase: "started" }));
    expect(timing()?.phase).toBe("stream");
    expect(selectPiSessionTimingForSession(store.getState(), "b")?.phase).toBe("wait");
    expect(selectPiSessionTimingForSession(store.getState(), null)).toBeNull();
    expect(
      piRpcSlice.reducer(undefined, sessionConnecting("history")).sessions.history.sessionTiming,
    ).toBeUndefined();
  });

  it("renders zero/missing honestly, keeps explanations tooltip-only and advances after a hidden/unmounted view", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const timing = transitionSessionTiming(undefined, "stream", 1000)!;
    const view = render(
      <CockpitCallStatistics timing={timing} cost={0} elapsed={{ label: "0s", ms: 0 }} />,
    );
    const row = screen.getByLabelText("Session call statistics");
    expect(row.textContent).toContain("$0.00");
    expect(row.querySelectorAll("dt")).toHaveLength(9);
    expect(row.querySelectorAll('[tabindex="0"]')).toHaveLength(10);
    expect(row.textContent).not.toContain("Current-connection");
    expect(row.querySelector("[aria-live]")).toBeNull();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText("Model stream").nextElementSibling?.textContent).toBe("2.0 s");
    view.unmount();
    act(() => vi.advanceTimersByTime(90000));
    render(<CockpitCallStatistics timing={timing} />);
    expect(screen.getByText("Model stream").nextElementSibling?.textContent).toBe("1.5 min");
    expect(screen.getByText("Total time").nextElementSibling?.textContent).toBe("—");
  });
});
