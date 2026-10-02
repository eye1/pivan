import { afterEach, describe, expect, it, vi } from "vitest";
import {
  piRpcSlice,
  sessionConnecting,
  turnRunning,
  toolCallUpdate,
  toolUseStarted,
  toolUseEnded,
  activityLoaded,
  compactHydrationStarted,
  compactHydrationSucceeded,
  compactHydrationReleased,
} from "../features/session-interaction/state/piRpcSlice";
import { deriveLongestLastingToolCalls } from "../features/cockpit/domain/cockpitGeneral";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
import { deriveToolTiming, type ToolTimingObservation } from "../shared/toolTiming";
import type { PiRpcActivityEntry } from "../shared/piActivity";

afterEach(() => vi.restoreAllMocks());

function running() {
  let state = piRpcSlice.reducer(undefined, sessionConnecting("s"));
  state = piRpcSlice.reducer(state, turnRunning("s"));
  return state;
}

function observedCall(id: string, argumentAt: number, executionAt: number, resultAt: number) {
  const clock = vi.spyOn(Date, "now");
  let state = running();
  clock.mockReturnValue(argumentAt);
  state = piRpcSlice.reducer(
    state,
    toolCallUpdate({ sessionId: "s", id, name: "read", input: "{}" }),
  );
  clock.mockReturnValue(executionAt);
  state = piRpcSlice.reducer(
    state,
    toolUseStarted({ sessionId: "s", id, name: "read", input: { path: `/ws/${id}` } }),
  );
  clock.mockReturnValue(resultAt);
  state = piRpcSlice.reducer(
    state,
    toolUseEnded({
      sessionId: "s",
      toolUseId: id,
      toolName: "read",
      content: "ok",
      isError: false,
    }),
  );
  return state.sessions.s.activityLog;
}

describe("frontend-observed tool phases", () => {
  it("derives individually known phases without synthesizing missing observations", () => {
    const timing: ToolTimingObservation = {
      basis: "frontend-observed-v1",
      toolUseId: "call",
      argumentStartedAt: 1000,
      executionStartedAt: 9000,
    };
    expect(deriveToolTiming(timing, "call", 10000)).toEqual({
      preparationMs: 8000,
      executionMs: null,
      totalMs: null,
    });
    expect(deriveToolTiming({ ...timing, resultAt: 10000 }, "foreign", 10000)).toEqual({
      preparationMs: null,
      executionMs: null,
      totalMs: null,
    });
    expect(deriveToolTiming({ ...timing, resultAt: 10000 }, "", 10000)).toEqual({
      preparationMs: null,
      executionMs: null,
      totalMs: null,
    });
    expect(
      deriveToolTiming({ ...timing, argumentStartedAt: 9000, resultAt: 10000 }, "call", 10000),
    ).toEqual({ preparationMs: 0, executionMs: 1000, totalMs: 1000 });
  });

  it("carries a compacted active execution start to its result without raw-history inference", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    let state = running();
    state = piRpcSlice.reducer(
      state,
      toolCallUpdate({ sessionId: "s", id: "active", name: "bash", input: "{}" }),
    );
    clock.mockReturnValue(2000);
    state = piRpcSlice.reducer(
      state,
      toolUseStarted({ sessionId: "s", id: "active", name: "bash", input: {} }),
    );
    const entries = trimAndCompactActivity([
      ...state.sessions.s.activityLog,
      ...Array.from(
        { length: 220 },
        (_, i): PiRpcActivityEntry => ({ type: "text", delta: `message ${i}`, ts: 3000 + i }),
      ),
    ]);
    state = piRpcSlice.reducer(state, activityLoaded({ sessionId: "s", entries }));
    clock.mockReturnValue(10000);
    state = piRpcSlice.reducer(
      state,
      toolUseEnded({ sessionId: "s", toolUseId: "active", content: "ok", isError: false }),
    );
    expect(deriveLongestLastingToolCalls(state.sessions.s.activityLog).rows[0]).toMatchObject({
      preparationMs: 1000,
      executionMs: 8000,
      durationMs: 9000,
    });
  });
  it("separates long preparation from short execution without moving the live pending start", () => {
    const log = observedCall("read", 1_000, 459_000, 459_250);
    expect(log[0]).toMatchObject({ startedAt: 1_000, ts: 459_000 });
    const row = deriveLongestLastingToolCalls(log).rows[0];
    expect(row).toMatchObject({ preparationMs: 458_000, executionMs: 250, durationMs: 458_250 });
  });

  it("keeps parallel streaming starts by exact identity across another call's execution", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    let state = running();
    for (const id of ["a", "b"]) {
      state = piRpcSlice.reducer(
        state,
        toolCallUpdate({ sessionId: "s", id, name: "bash", input: "{}" }),
      );
    }
    clock.mockReturnValue(2_000);
    state = piRpcSlice.reducer(
      state,
      toolUseStarted({ sessionId: "s", id: "a", name: "bash", input: {} }),
    );
    clock.mockReturnValue(3_000);
    state = piRpcSlice.reducer(
      state,
      toolCallUpdate({ sessionId: "s", id: "b", name: "bash", input: '{"command":"b"}' }),
    );
    clock.mockReturnValue(8_000);
    state = piRpcSlice.reducer(
      state,
      toolUseStarted({ sessionId: "s", id: "b", name: "bash", input: {} }),
    );
    clock.mockReturnValue(9_000);
    state = piRpcSlice.reducer(
      state,
      toolUseEnded({ sessionId: "s", toolUseId: "b", content: "failed", isError: true }),
    );
    clock.mockReturnValue(10_000);
    state = piRpcSlice.reducer(
      state,
      toolUseEnded({ sessionId: "s", toolUseId: "a", content: "ok", isError: false }),
    );
    expect(deriveLongestLastingToolCalls(state.sessions.s.activityLog).rows).toMatchObject([
      { toolId: "a", preparationMs: 1_000, executionMs: 8_000, durationMs: 9_000 },
      { toolId: "b", preparationMs: 7_000, executionMs: 1_000, durationMs: 8_000, status: "error" },
    ]);
  });

  it("orders by Total, not Execution, with no phase selector", () => {
    const log = [
      ...observedCall("prep-heavy", 1_000, 459_000, 459_250),
      ...observedCall("execution-heavy", 500_000, 560_000, 860_000),
    ];
    const model = deriveLongestLastingToolCalls(log);
    expect(model.rows.map((row) => row.toolId)).toEqual(["prep-heavy", "execution-heavy"]);
    expect(model.rows[1]).toMatchObject({
      preparationMs: 60_000,
      executionMs: 300_000,
      durationMs: 360_000,
    });
  });

  it("retains facts through compaction, hydration and hydration release", () => {
    const log = observedCall("old", 1_000, 9_000, 10_000);
    const entries = trimAndCompactActivity([
      ...log,
      ...Array.from(
        { length: 220 },
        (_, i): PiRpcActivityEntry => ({ type: "text", delta: `message ${i}`, ts: 20_000 + i }),
      ),
    ]);
    expect(deriveLongestLastingToolCalls(entries).rows[0]).toMatchObject({
      preparationMs: 8_000,
      executionMs: 1_000,
      durationMs: 9_000,
    });
    let state = running();
    state = piRpcSlice.reducer(state, activityLoaded({ sessionId: "s", entries }));
    const compact = entries[1];
    if (compact.type !== "compact") throw new Error("Expected compact result");
    state = piRpcSlice.reducer(
      state,
      compactHydrationStarted({ sessionId: "s", compactId: compact.id }),
    );
    state = piRpcSlice.reducer(
      state,
      compactHydrationSucceeded({
        sessionId: "s",
        compactId: compact.id,
        entry: {
          type: "tool-result",
          toolUseId: "foreign",
          content: "history",
          isError: false,
          durationMs: 999_999,
          ts: 999_999,
        },
      }),
    );
    expect(deriveLongestLastingToolCalls(state.sessions.s.activityLog).rows[0]).toMatchObject({
      preparationMs: 8_000,
      executionMs: 1_000,
      durationMs: 9_000,
    });
    state = piRpcSlice.reducer(
      state,
      compactHydrationReleased({ sessionId: "s", compactId: compact.id }),
    );
    expect(deriveLongestLastingToolCalls(state.sessions.s.activityLog).rows[0].executionMs).toBe(
      1_000,
    );
  });

  it("does not reinterpret legacy duration or adjacent/missing starts", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "unrelated", name: "bash", input: {}, ts: 1_000 },
      {
        type: "tool-result",
        toolUseId: "legacy",
        toolName: "bash",
        content: "ok",
        isError: false,
        durationMs: 9_000,
        ts: 10_000,
      },
      {
        type: "compact",
        id: "legacy-compact",
        originalType: "tool-result",
        title: "Result: read",
        toolUseId: "old",
        durationMs: 999_999,
        ts: 20_000,
      },
    ];
    const model = deriveLongestLastingToolCalls(log);
    expect(model.eligibleDurationCount).toBe(0);
    expect(model.unavailableDurationCount).toBe(2);
    expect(model.unavailableRows).toHaveLength(2);
    expect(deriveLongestLastingToolCalls(log, 0).unavailableRows).toEqual([]);
    expect(model.unavailableRows[0]).toMatchObject({
      preparationLabel: "Unavailable",
      executionLabel: "Unavailable",
      durationLabel: "Unavailable",
    });
  });

  it("shows known execution but unknown preparation/Total when streaming was not observed", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    let state = running();
    state = piRpcSlice.reducer(
      state,
      toolUseStarted({ sessionId: "s", id: "direct", name: "edit", input: {} }),
    );
    clock.mockReturnValue(10_000);
    state = piRpcSlice.reducer(
      state,
      toolUseEnded({ sessionId: "s", toolUseId: "direct", content: "ok", isError: false }),
    );
    const model = deriveLongestLastingToolCalls(state.sessions.s.activityLog);
    expect(model.rows).toEqual([]);
    expect(model.unavailableRows[0]).toMatchObject({
      preparationMs: null,
      executionMs: 9_000,
      durationLabel: "Unavailable",
    });
  });

  it.each([Number.NaN, Infinity, -1, 11_000])(
    "rejects malformed/reversed execution timestamps: %s",
    (executionAt) => {
      const model = deriveLongestLastingToolCalls(observedCall("bad", 1_000, executionAt, 10_000));
      expect(model.rows).toEqual([]);
      expect(model.unavailableRows[0]).toMatchObject({ preparationMs: null, executionMs: null });
    },
  );

  it("keeps a trustworthy execution phase if the argument clock was reversed", () => {
    const model = deriveLongestLastingToolCalls(observedCall("clock", 9_000, 1_000, 10_000));
    expect(model.rows).toEqual([]);
    expect(model.unavailableRows[0]).toMatchObject({ preparationMs: null, executionMs: 9_000 });
  });

  it("does not borrow an ambiguous duplicate execution start", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    let state = running();
    state = piRpcSlice.reducer(
      state,
      toolCallUpdate({ sessionId: "s", id: "dup", name: "bash", input: "{}" }),
    );
    for (const ts of [2_000, 3_000]) {
      clock.mockReturnValue(ts);
      state = piRpcSlice.reducer(
        state,
        toolUseStarted({ sessionId: "s", id: "dup", name: "bash", input: {} }),
      );
    }
    clock.mockReturnValue(10_000);
    state = piRpcSlice.reducer(
      state,
      toolUseEnded({ sessionId: "s", toolUseId: "dup", content: "ok", isError: false }),
    );
    const model = deriveLongestLastingToolCalls(state.sessions.s.activityLog);
    expect(model.rows).toEqual([]);
    expect(model.unavailableRows[0].executionMs).toBeNull();
  });
});
