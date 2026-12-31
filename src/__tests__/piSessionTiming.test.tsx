import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  projectSessionTiming,
  transitionSessionTiming,
  captureSessionTiming,
  validTimingBaseline,
  type PiSessionTiming,
} from "../shared/piSessionTiming";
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
  userInputSent,
  compactionStarted,
  compactionEnded,
  clearActivity,
  activityLoaded,
  responseMeasurementReceived,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiSessionTimingForSession } from "../features/session-interaction/state/piRpcSelectors";
import { createTestStore } from "./factories/store";
import { TIMING_DISPLAY_MIN_MS } from "../features/cockpit/domain/timingDisplay";
import { formatSessionElapsedMs } from "../shared/piSessionStatus";
import { measurementFixture } from "./factories/piResponseMeasurement";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { CockpitSessionTiming } from "../features/cockpit/ui/CockpitSessionTiming";
import { renderWithProviders } from "./test-utils";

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

function renderTiming(timing: PiSessionTiming, showZero = false) {
  const initial = piRpcSlice.reducer(undefined, sessionConnecting("a"));
  const a = { ...initial.sessions.a, sessionTiming: timing };
  if (showZero)
    a.activityRange = {
      sessionId: null,
      stopMessageId: null,
      complete: true,
      activityCount: 1,
      startMs: timing.boundaryAt,
      endMs: timing.boundaryAt,
    };
  return renderWithProviders(
    <CockpitCallStatistics cost={0} timingView={<CockpitSessionTiming sessionId="a" />} />,
    { preloadedState: { piRpc: { sessions: { a } } } },
  );
}

describe("exclusive current-connection timing", () => {
  it("keeps the previous timing and sequence on stale or malformed observations", () => {
    const { store, at, timing } = session();
    store.dispatch(turnRunning("a"));
    const measurement = measurementFixture({
      generation: 3,
      sequence: 1,
      phase: "waiting",
      firstMs: null,
    });
    const publish = (m: typeof measurement) =>
      store.dispatch(
        responseMeasurementReceived({
          sessionId: "a",
          measurement: m,
          receivedAt: Date.now(),
        }),
      );
    publish(measurement);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "paused" }));
    const previous = timing();
    at(2000);
    publish(measurement);
    publish({ ...measurement, sequence: 2, elapsedMs: NaN });
    expect(timing()).toBe(previous);
    expect(store.getState().piRpc.sessions.a.responseMeasurement?.measurement.sequence).toBe(1);
    publish({ ...measurement, sequence: 2 });
    expect(timing()?.phase).toBe("model");
  });

  it("retains only captured observations across a reset gap and resumes confirmed phases", () => {
    const { store, at, timing } = session();
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/saved/a" }));
    at(2000);
    store.dispatch(turnRunning("a"));
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    at(4000);
    store.dispatch(textReceived({ sessionId: "a", delta: "output" }));
    const baseline = captureSessionTiming(timing()!, "a", "/saved/a", 7000, 7)!;
    expect(baseline.totals).toEqual({ idle: 0, model: 5000, tool: 0 });
    const fresh = createTestStore();
    at(30000);
    fresh.dispatch(sessionConnecting("a"));
    fresh.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/saved/a" }));
    fresh.dispatch(
      piRpcSlice.actions.recoveryLiveFactsApplied({
        sessionId: "a",
        running: true,
        compacting: false,
        tools: ["one", "two"],
        question: null,
      }),
    );
    fresh.dispatch(
      responseMeasurementReceived({
        sessionId: "a",
        measurement: measurementFixture({ generation: 7 }),
        receivedAt: Date.now(),
      }),
    );
    fresh.dispatch(piRpcSlice.actions.recoveryTimingApplied(baseline));
    at(32000);
    expect(
      projectSessionTiming(fresh.getState().piRpc.sessions.a.sessionTiming, Date.now()),
    ).toEqual({ idle: 0, model: 5000, tool: 2000 });
    expect(validTimingBaseline({ ...baseline, totals: { ...baseline.totals, model: NaN } })).toBe(
      false,
    );
    fresh.dispatch(
      piRpcSlice.actions.recoveryTimingApplied({ ...baseline, sessionPath: "/foreign" }),
    );
    expect(fresh.getState().piRpc.sessions.a.sessionTiming?.totals).toEqual(baseline.totals);
    fresh.dispatch(sessionConnecting("a"));
    expect(fresh.getState().piRpc.sessions.a.sessionTiming).toBeUndefined();
  });

  it("retains pending observed question portions without crediting unanswered Idle or the gap", () => {
    const { store, at, timing } = session();
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/saved/a" }));
    store.dispatch(turnRunning("a"));
    at(2000);
    store.dispatch(questionReceived({ sessionId: "a", id: "q", method: "confirm" }));
    const baseline = captureSessionTiming(timing()!, "a", "/saved/a", 5000, 7)!;
    expect(baseline.pendingIdle?.ms).toBe(3000);
    expect(baseline.totals.idle).toBe(0);
    at(20000);
    const fresh = createTestStore();
    fresh.dispatch(sessionConnecting("a"));
    fresh.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/saved/a" }));
    fresh.dispatch(
      piRpcSlice.actions.recoveryLiveFactsApplied({
        sessionId: "a",
        running: true,
        compacting: false,
        tools: [],
        question: { id: "q", method: "confirm" },
      }),
    );
    fresh.dispatch(
      responseMeasurementReceived({
        sessionId: "a",
        measurement: measurementFixture({ generation: 7 }),
        receivedAt: Date.now(),
      }),
    );
    fresh.dispatch(piRpcSlice.actions.recoveryTimingApplied(baseline));
    expect(projectSessionTiming(fresh.getState().piRpc.sessions.a.sessionTiming, 22000)?.idle).toBe(
      0,
    );
    at(22000);
    fresh.dispatch(questionAnswered({ sessionId: "a", id: "q" }));
    expect(fresh.getState().piRpc.sessions.a.sessionTiming?.totals.idle).toBe(5000);
  });
  it("settles supplied boundaries once, projects without mutation, and rejects invalid clocks", () => {
    const idle = transitionSessionTiming(undefined, "idle", 1000)!;
    const model = transitionSessionTiming(idle, "model", 2000)!;
    expect(transitionSessionTiming(model, "model", 3000)).toBe(model);
    expect(projectSessionTiming(model, 4000)).toEqual({ idle: 0, model: 2000, tool: 0 });
    expect(model.totals.model).toBe(0);
    expect(transitionSessionTiming(model, "tool", NaN)).toBe(model);
    expect(transitionSessionTiming(undefined, "tool", Infinity)).toBeUndefined();
    const backwards = transitionSessionTiming(model, "model", 500)!;
    expect(backwards.phase).toBeNull();
    expect(projectSessionTiming(backwards, 9000)).toEqual(model.totals);
    expect(projectSessionTiming(model, 1500)).toEqual(model.totals);
    expect(projectSessionTiming(null, 4000)).toBeNull();
  });

  it("counts all three categories, output silence and overlapping tools as an exclusive wall-clock union", () => {
    const { store, at, totals, timing } = session();
    at(2000);
    store.dispatch(turnRunning("a"));
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    at(3000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "output" }));
    store.dispatch(textReceived({ sessionId: "a", delta: "" }));
    expect(timing()?.phase).toBe("model");
    at(4000);
    store.dispatch(thinkingReceived({ sessionId: "a", delta: "visible" }));
    at(6000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    expect(timing()?.phase).toBe("model");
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
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "paused", modelTurn: true }));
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
    expect(totals()).toEqual({ idle: 2000, model: 13000, tool: 4000 });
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
    expect(totals()).toEqual({ idle: 0, model: 1000, tool: 0 });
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
    expect(totals()).toEqual({ idle: 0, model: 0, tool: 2000 });
    expect(timing()?.phase).toBeNull();
    store.dispatch(sessionDisconnected("a"));
    at(10000);
    store.dispatch(sessionConnected("a"));
    expect(timing()?.totals).toEqual({ idle: 0, model: 0, tool: 0 });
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
    expect(totals()).toEqual({ idle: 0, model: 1000, tool: 0 });
    store.dispatch(sessionRemoved("a"));
    expect(timing()).toBeNull();
  });

  it("counts a completed between-run wait once, not initial, live or final disconnected waits", () => {
    const { store, at, totals } = session();
    at(11000);
    expect(totals()?.idle).toBe(0);
    store.dispatch(turnRunning("a"));
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    at(20000);
    store.dispatch(turnIdle("a"));
    at(80000);
    expect(totals()).toEqual({ idle: 0, model: 9000, tool: 0 });
    store.dispatch(turnIdle("a"));
    store.dispatch(clearActivity("a"));
    store.dispatch(activityLoaded({ sessionId: "a", entries: [] }));
    at(84000);
    store.dispatch(userInputSent({ sessionId: "a", text: "next" }));
    expect(totals()?.idle).toBe(0);
    at(85000);
    store.dispatch(turnRunning("a"));
    store.dispatch(turnRunning("a"));
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    expect(totals()?.idle).toBe(65000);
    at(90000);
    store.dispatch(turnIdle("a"));
    at(1000000);
    expect(totals()?.idle).toBe(65000);
    store.dispatch(sessionDisconnected("a"));
    store.dispatch(sessionDisconnected("a"));
    expect(totals()).toEqual({ idle: 65000, model: 14000, tool: 0 });
    expect(store.getState().piRpc.sessions.a.isRunning).toBe(false);
  });

  it("commits only exclusive question portions on the matching answer across tool overlap", () => {
    const { store, at, totals, timing } = session();
    store.dispatch(turnRunning("a"));
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    at(30000);
    store.dispatch(questionReceived({ sessionId: "a", id: "q", method: "confirm" }));
    at(35000);
    expect(totals()?.idle).toBe(0);
    store.dispatch(toolUseStarted({ sessionId: "a", id: "t", name: "bash", input: {} }));
    at(40000);
    store.dispatch(questionReceived({ sessionId: "a", id: "q", method: "confirm" }));
    store.dispatch(toolUseEnded({ sessionId: "a", toolUseId: "t", content: "ok", isError: false }));
    at(45000);
    expect(totals()?.idle).toBe(0);
    store.dispatch(questionAnswered({ sessionId: "a", id: "q" }));
    expect(totals()).toEqual({ idle: 10000, model: 29000, tool: 5000 });
    expect(timing()?.phase).toBe("model");
    expect(store.getState().piRpc.sessions.a.isRunning).toBe(true);
    store.dispatch(questionAnswered({ sessionId: "a", id: "q" }));
    expect(totals()?.idle).toBe(10000);
  });

  it.each(["settled", "aborted", "error", "disconnect", "compaction-abort"])(
    "discards unanswered question portions on %s and retains previously completed Idle",
    (terminal) => {
      const { store, at, totals, timing } = session();
      store.dispatch(turnRunning("a"));
      at(2000);
      store.dispatch(turnIdle("a"));
      at(5000);
      store.dispatch(turnRunning("a"));
      at(10000);
      store.dispatch(questionReceived({ sessionId: "a", id: "q", method: "input" }));
      at(15000);
      if (terminal === "settled") store.dispatch(turnIdle("a"));
      if (terminal === "aborted") store.dispatch(turnAborted("a"));
      if (terminal === "error") store.dispatch(sessionError({ sessionId: "a", message: "failed" }));
      if (terminal === "disconnect") store.dispatch(sessionDisconnected("a"));
      if (terminal === "compaction-abort") {
        store.dispatch(compactionEnded({ sessionId: "a", reason: "manual", aborted: true }));
        expect(store.getState().piRpc.sessions.a.isRunning).toBe(true);
        expect(timing()?.pendingIdle).not.toBeNull();
        store.dispatch(turnIdle("a"));
      }
      at(20000);
      store.dispatch(questionAnswered({ sessionId: "a", id: "q" }));
      expect(totals()?.idle).toBe(3000);
      expect(timing()?.pendingIdle).toBeNull();
      expect(store.getState().piRpc.sessions.a.isRunning).toBe(false);
    },
  );

  it("discards replaced/unmatched questions without treating metadata or tool/model progress as answers", () => {
    const { store, at, totals, timing } = session();
    store.dispatch(turnRunning("a"));
    at(2000);
    store.dispatch(questionReceived({ sessionId: "a", id: "old", method: "input" }));
    at(4000);
    store.dispatch(questionReceived({ sessionId: "a", id: "new", method: "input" }));
    at(7000);
    store.dispatch(questionAnswered({ sessionId: "a", id: "old" }));
    expect(totals()?.idle).toBe(0);
    store.dispatch(textReceived({ sessionId: "a", delta: "continuing" }));
    at(8000);
    store.dispatch(questionAnswered({ sessionId: "a", id: "new" }));
    expect(totals()?.idle).toBe(0);
    expect(timing()?.phase).toBe("model");
    at(9000);
    store.dispatch(questionReceived({ sessionId: "a", id: "third", method: "confirm" }));
    at(10000);
    store.dispatch(questionReceived({ sessionId: "a", id: "fourth", method: "confirm" }));
    at(12000);
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    store.dispatch(turnRunning("a"));
    expect(totals()?.idle).toBe(0);
    store.dispatch(questionAnswered({ sessionId: "a", id: "fourth" }));
    expect(totals()?.idle).toBe(2000);
    expect(totals()?.model).toBe(2000);
  });

  it("drops pending portions on clock reversal and rejects invalid completion clocks", () => {
    const start = transitionSessionTiming(undefined, "idle", 1000, {
      type: "start",
      questionId: "q",
    })!;
    const tool = transitionSessionTiming(start, "tool", 2000)!;
    expect(tool.pendingIdle?.ms).toBe(1000);
    expect(projectSessionTiming(tool, Infinity)?.idle).toBe(0);
    const invalid = transitionSessionTiming(tool, "model", NaN, {
      type: "complete",
      questionId: "q",
    })!;
    expect(invalid.pendingIdle).toBeNull();
    expect(invalid.totals).toEqual(tool.totals);
    const reversed = transitionSessionTiming(tool, "idle", 500)!;
    expect(reversed.pendingIdle).toBeNull();
    const completed = transitionSessionTiming(reversed, "model", 9000, {
      type: "complete",
      questionId: "q",
    })!;
    expect(completed.totals.idle).toBe(0);
    expect(projectSessionTiming(completed, Number.MAX_SAFE_INTEGER + 1)).toEqual(completed.totals);
  });

  it("keeps pending and completed waits independent in multiple sessions and resets replacement/reconnect", () => {
    const { store, at, totals, timing } = session();
    store.dispatch(turnRunning("a"));
    at(2000);
    store.dispatch(turnIdle("a"));
    store.dispatch(sessionConnecting("b"));
    store.dispatch(sessionConnected("b"));
    at(7000);
    store.dispatch(turnRunning("b"));
    expect(selectPiSessionTimingForSession(store.getState(), "b")?.totals.idle).toBe(0);
    store.dispatch(turnRunning("a"));
    expect(totals()?.idle).toBe(5000);
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/one" }));
    expect(totals()?.idle).toBe(5000);
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/two" }));
    expect(timing()).toBeNull();
    store.dispatch(sessionDisconnected("a"));
    store.dispatch(sessionConnected("a"));
    expect(totals()?.idle).toBe(0);
    expect(timing()?.pendingIdle).toBeNull();
  });

  it("renders frozen completed Idle through a hidden/unmounted row and explains excluded waits", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const pending = transitionSessionTiming(undefined, "idle", 1000, {
      type: "start",
      questionId: null,
    })!;
    const idleMs = TIMING_DISPLAY_MIN_MS + 1000;
    const completed = transitionSessionTiming(pending, "model", 1000 + idleMs, {
      type: "complete",
      questionId: null,
    })!;
    const finalWait = transitionSessionTiming(completed, "idle", 2000 + idleMs, {
      type: "start",
      questionId: null,
    })!;
    const view = renderTiming(finalWait);
    expect(finalWait.totals).toMatchObject({ idle: idleMs, model: 1000 });
    expect(screen.getByText("Operator wait").nextElementSibling?.textContent).toBe(
      formatSessionElapsedMs(idleMs),
    );
    fireEvent.focus(screen.getByText("Operator wait").parentElement!);
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Completed connected operator waits only.",
    );
    act(() => vi.advanceTimersByTime(90000));
    expect(screen.getByText("Operator wait").nextElementSibling?.textContent).toBe(
      formatSessionElapsedMs(idleMs),
    );
    view.unmount();
    act(() => vi.advanceTimersByTime(90000));
    renderTiming(finalWait);
    expect(screen.getByText("Operator wait").nextElementSibling?.textContent).toBe(
      formatSessionElapsedMs(idleMs),
    );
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
    expect(timing()?.phase).toBe("model");
    expect(selectPiSessionTimingForSession(store.getState(), "b")?.phase).toBe("model");
    expect(selectPiSessionTimingForSession(store.getState(), null)).toBeNull();
    expect(
      piRpcSlice.reducer(undefined, sessionConnecting("history")).sessions.history.sessionTiming,
    ).toBeUndefined();
  });

  it("renders zero/missing honestly, keeps explanations tooltip-only and advances after a hidden/unmounted view", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.setSystemTime(1000);
    const timing = transitionSessionTiming(undefined, "model", 1000)!;
    const view = renderTiming(timing, true);
    const row = screen.getByLabelText("Session call statistics");
    expect(row.textContent).toContain("$0.00");
    expect(
      row.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
    ).toHaveLength(5);
    expect(row.querySelectorAll(".cockpit-context-composition dt")).toHaveLength(1);
    expect(row.querySelectorAll('[tabindex="0"]')).toHaveLength(7);
    expect(row.querySelector("details, summary")).toBeNull();
    expect(row.querySelector("[aria-live]")).toBeNull();
    act(() => vi.advanceTimersByTime(9999));
    expect(screen.queryByText("Model work")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText("Model work").nextElementSibling?.textContent).toBe("10s");
    view.unmount();
    act(() => vi.advanceTimersByTime(90000));
    renderTiming(timing);
    expect(screen.getByText("Model work").nextElementSibling?.textContent).toBe("1m 40s");
    expect(screen.getByText("Total").nextElementSibling?.textContent).toBe("—");
  });
});
