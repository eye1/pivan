import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  projectSessionTiming,
  transitionSessionTiming,
  captureSessionTiming,
  validTimingBaseline,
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
import { measurementFixture } from "./factories/piResponseMeasurement";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { sampleTimingPresentation } from "../features/cockpit/domain/timingPresentation";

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
  it("binds only empty native coverage, classifies raw arguments/thinking and rejects attachment or restore cuts", () => {
    const { store, at, timing, totals } = session();
    store.dispatch(turnRunning("a"));
    const publish = (
      sequence: number,
      subtype: "text" | "arguments" | "thinking" | null,
      activeTokens: number,
    ) => {
      store.dispatch(
        responseMeasurementReceived({
          sessionId: "a",
          receivedAt: Date.now(),
          measurement: measurementFixture({
            generation: 9,
            sequence,
            attempt: 1,
            phase: subtype ? "streaming" : "waiting",
            completed: null,
            firstMs: null,
            lastMs: null,
            modelOutput: {
              finalizedTokens: 0,
              finalizedAttempts: 0,
              activeTokens,
              complete: true,
              subtype,
            },
          }),
        }),
      );
    };
    publish(1, null, 0);
    expect(timing()?.outputGeneration).toBe(9);
    at(2000);
    publish(2, "text", 2);
    at(4000);
    publish(3, "thinking", 2);
    at(14000);
    publish(4, "arguments", 8);
    at(22000);
    expect(totals()?.split).toEqual({ thinking: 10000, text: 2000, arguments: 8000 });
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "output" }));
    expect(timing()?.streamSubtype).toBe("arguments"); // Empty metadata cannot invent unsplit time.
    const baseline = captureSessionTiming(timing()!, "a", "/saved/a", 22000, 9)!;
    store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/saved/a" }));
    store.dispatch(piRpcSlice.actions.recoveryTimingApplied(baseline));
    expect(timing()?.outputGeneration).toBeNull();
    publish(5, "arguments", 8);
    expect(timing()?.outputGeneration).toBeNull(); // Never rebind over an incompatible checkpoint.
    const fresh = session();
    fresh.store.dispatch(turnRunning("a"));
    fresh.store.dispatch(
      responseMeasurementReceived({
        sessionId: "a",
        receivedAt: Date.now(),
        measurement: measurementFixture({
          generation: 9,
          attempt: 1,
          modelOutput: {
            finalizedTokens: 0,
            activeTokens: 8,
            finalizedAttempts: 0,
            complete: true,
            subtype: "arguments",
          },
        }),
      }),
    );
    expect(fresh.timing()?.outputGeneration).toBeNull(); // Midstream attachment is not a full population.
  });
  it("invalidates only a newer malformed cut, not duplicate or stale native facts", () => {
    const { store, timing } = session();
    store.dispatch(turnRunning("a"));
    const measurement = measurementFixture({
      generation: 3,
      sequence: 1,
      attempt: 1,
      phase: "waiting",
      firstMs: null,
      lastMs: null,
      modelOutput: {
        finalizedTokens: 0,
        activeTokens: 0,
        finalizedAttempts: 0,
        complete: true,
        subtype: null,
      },
    });
    const publish = (m: typeof measurement) =>
      store.dispatch(
        responseMeasurementReceived({ sessionId: "a", measurement: m, receivedAt: Date.now() }),
      );
    publish(measurement);
    expect(timing()?.outputGeneration).toBe(3);
    publish({ ...measurement, modelOutput: { ...measurement.modelOutput!, activeTokens: NaN } });
    expect(timing()?.outputGeneration).toBe(3); // Duplicate rejected without poisoning current facts.
    publish({
      ...measurement,
      sequence: 2,
      modelOutput: { ...measurement.modelOutput!, activeTokens: NaN },
    });
    expect(timing()?.outputGeneration).toBeNull();
    expect(store.getState().piRpc.sessions.a.responseMeasurement?.measurement.sequence).toBe(1);
  });

  it("accepts complete native attachment pairs independently of timing and rejects newer malformed pairs", () => {
    const { store, timing } = session();
    const measurement = measurementFixture({
      generation: 7,
      modelOutput: {
        rateBasis: "nativeDelivery",
        finalizedTokens: 30,
        activeTokens: 10,
        finalizedAttempts: 1,
        complete: true,
        subtype: "text",
        decode: { basis: "nativeChunks", tokens: 20, elapsedMs: 1000 },
      },
    });
    const publish = (sequence: number, elapsedMs = 1000) =>
      store.dispatch(
        responseMeasurementReceived({
          sessionId: "a",
          receivedAt: Date.now(),
          measurement: {
            ...measurement,
            sequence,
            modelOutput: {
              ...measurement.modelOutput!,
              decode: { basis: "nativeChunks", tokens: 20, elapsedMs },
            },
          },
        }),
      );
    const rate = () =>
      sampleTimingPresentation(
        {
          timing: timing(),
          measurement: store.getState().piRpc.sessions.a.responseMeasurement?.measurement,
        },
        Date.now(),
      ).outputRate;
    publish(1);
    expect(timing()?.outputGeneration).toBeNull(); // No matching frontend coverage needed.
    expect(rate()).toBe(20);
    publish(1, 0); // Stale malformed data cannot poison the accepted pair.
    expect(rate()).toBe(20);
    publish(2, 0);
    expect(rate()).toBeNull();
    publish(3);
    expect(rate()).toBe(20);
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "a",
        receivedAt: Date.now(),
        measurement: {
          ...measurement,
          sequence: 4,
          modelOutput: { ...measurement.modelOutput!, rateBasis: "generationUnavailable" },
        },
      }),
    );
    expect(rate()).toBeNull(); // Same-native attachment cannot promote Claude delivery into generation.
    publish(3); // A late older native-delivery snapshot cannot undo the new meaning.
    expect(rate()).toBeNull();
    store.dispatch(sessionDisconnected("a"));
    expect(rate()).toBeNull();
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
    expect(baseline.totals).toEqual({
      idle: 0,
      wait: 2000,
      stream: 3000,
      tool: 0,
      split: { thinking: 0, text: 3000, arguments: 0 },
    });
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
    ).toEqual({
      idle: 0,
      wait: 2000,
      stream: 3000,
      tool: 2000,
      split: { thinking: 0, text: 3000, arguments: 0 },
    });
    expect(validTimingBaseline({ ...baseline, totals: { ...baseline.totals, wait: NaN } })).toBe(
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
    const wait = transitionSessionTiming(idle, "wait", 2000)!;
    expect(transitionSessionTiming(wait, "wait", 3000)).toBe(wait);
    expect(projectSessionTiming(wait, 4000)).toEqual({
      idle: 0,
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
    expect(totals()).toEqual({
      idle: 2000,
      wait: 8000,
      stream: 5000,
      tool: 4000,
      split: { thinking: 3000, text: 1000, arguments: 1000 },
    });
    expect(
      [totals()!.idle, totals()!.wait, totals()!.stream, totals()!.tool].reduce(
        (sum, value) => sum + value,
        0,
      ),
    ).toBe(19000);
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
    expect(totals()).toEqual({ idle: 0, wait: 1000, stream: 0, tool: 0 });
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
    expect(totals()).toEqual({ idle: 0, wait: 0, stream: 0, tool: 2000 });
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
    expect(totals()).toEqual({ idle: 0, wait: 1000, stream: 0, tool: 0 });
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
    expect(totals()).toEqual({ idle: 0, wait: 9000, stream: 0, tool: 0 });
    store.dispatch(turnIdle("a"));
    store.dispatch(clearActivity("a"));
    store.dispatch(activityLoaded({ sessionId: "a", entries: [] }));
    at(84000);
    // This is an input-intent receipt, not a correlated accepted RPC response.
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
    expect(totals()).toEqual({ idle: 65000, wait: 14000, stream: 0, tool: 0 });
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
    expect(totals()).toEqual({ idle: 10000, wait: 29000, stream: 0, tool: 5000 });
    expect(timing()?.phase).toBe("wait");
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
        // Operation cancellation must not end this still-unanswered question/run.
        expect(store.getState().piRpc.sessions.a.isRunning).toBe(true);
        expect(timing()?.pendingIdle).not.toBeNull();
        store.dispatch(turnIdle("a")); // Only actual run settlement discards it.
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
    expect(timing()?.phase).toBe("stream");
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
    expect(totals()?.stream).toBe(2000);
  });

  it("drops pending portions on clock reversal and rejects invalid completion clocks", () => {
    const start = transitionSessionTiming(undefined, "idle", 1000, {
      type: "start",
      questionId: "q",
    })!;
    const tool = transitionSessionTiming(start, "tool", 2000)!;
    expect(tool.pendingIdle?.ms).toBe(1000);
    expect(projectSessionTiming(tool, Infinity)?.idle).toBe(0);
    const invalid = transitionSessionTiming(tool, "wait", NaN, {
      type: "complete",
      questionId: "q",
    })!;
    expect(invalid.pendingIdle).toBeNull();
    expect(invalid.totals).toEqual(tool.totals);
    const reversed = transitionSessionTiming(tool, "idle", 500)!;
    expect(reversed.pendingIdle).toBeNull();
    const completed = transitionSessionTiming(reversed, "wait", 9000, {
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
    const completed = transitionSessionTiming(pending, "wait", 3000, {
      type: "complete",
      questionId: null,
    })!;
    const finalWait = transitionSessionTiming(completed, "idle", 4000, {
      type: "start",
      questionId: null,
    })!;
    const view = render(<CockpitCallStatistics timing={finalWait} />);
    expect(finalWait.totals).toMatchObject({ idle: 2000, wait: 1000 });
    expect(screen.getByText("Operator wait").nextElementSibling?.textContent).toBe("2s");
    fireEvent.focus(screen.getByText("Operator wait").parentElement!);
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Completed connected operator waits only.",
    );
    expect(screen.queryByText("Timing details")).toBeNull();
    act(() => vi.advanceTimersByTime(90000));
    expect(screen.getByText("Operator wait").nextElementSibling?.textContent).toBe("2s");
    view.unmount();
    act(() => vi.advanceTimersByTime(90000));
    render(<CockpitCallStatistics timing={finalWait} />);
    expect(screen.getByText("Operator wait").nextElementSibling?.textContent).toBe("2s");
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
    expect(
      row.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
    ).toHaveLength(7);
    expect(row.querySelectorAll(".cockpit-context-composition dt")).toHaveLength(1);
    // Six metrics, chart and Total, plus one compact unavailable context row;
    // subthreshold timing rows add no focus stop.
    expect(row.querySelectorAll('[tabindex="0"]')).toHaveLength(9);
    expect(row.querySelector(".cockpit-call-statistics-storage")).toBeNull();
    expect(screen.queryByText("Timing details")).toBeNull();
    expect(row.querySelector("details, summary")).toBeNull();
    expect(row.querySelector("[aria-live]")).toBeNull();
    act(() => vi.advanceTimersByTime(9999));
    expect(screen.queryByText("Model stream")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText("Model stream").nextElementSibling?.textContent).toBe("10s");
    view.unmount();
    act(() => vi.advanceTimersByTime(90000));
    render(<CockpitCallStatistics timing={timing} />);
    expect(screen.getByText("Model stream").nextElementSibling?.textContent).toBe("1m 40s");
    expect(screen.getByText("Total").nextElementSibling?.textContent).toBe("—");
  });
});
