import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { measurementFixture } from "./factories/piResponseMeasurement";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { captureSessionTiming, projectSessionTiming } from "../shared/piSessionTiming";
import { timingBreakdown } from "../features/cockpit/domain/timingBreakdown";

const {
  sessionConnecting,
  sessionConnected,
  sessionPathUpdated,
  turnRunning,
  responsePhaseChanged,
  textReceived,
  turnIdle,
  sessionDisconnected,
  recoveryTimingApplied,
  durableTimingReceived,
} = piRpcSlice.actions;
afterEach(() => vi.restoreAllMocks());
const totals = { idle: 100, wait: 200, stream: 300, tool: 400 };
function setup() {
  let now = 1000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const store = createTestStore();
  store.dispatch(sessionConnecting("a"));
  store.dispatch(sessionConnected("a"));
  store.dispatch(sessionPathUpdated({ sessionId: "a", sessionPath: "/saved/a" }));
  const apply = (saved: typeof totals | null = totals, overrides = {}) =>
    store.dispatch(
      durableTimingReceived({
        sessionId: "a",
        sessionPath: "/saved/a",
        connectionGeneration: 1,
        totals: saved,
        ...overrides,
      }),
    );
  return {
    store,
    apply,
    at: (n: number) => {
      now = n;
    },
    timing: () => store.getState().piRpc.sessions.a.sessionTiming!,
  };
}

describe("durable timing recovery", () => {
  it("adds saved coverage once without losing observations during asynchronous load", () => {
    const { store, apply, at, timing } = setup();
    store.dispatch(turnRunning("a"));
    store.dispatch(responsePhaseChanged({ sessionId: "a", phase: "started" }));
    at(2000);
    store.dispatch(textReceived({ sessionId: "a", delta: "new" }));
    at(3000);
    apply();
    const expected = {
      idle: 100,
      wait: 1200,
      stream: 1300,
      tool: 400,
      split: { thinking: 0, text: 1000, arguments: 0 },
    };
    expect(projectSessionTiming(timing(), 3000)).toEqual(expected);
    apply();
    expect(projectSessionTiming(timing(), 3000)).toEqual(expected);
    at(4000);
    store.dispatch(turnIdle("a"));
    expect(timing().totals.stream).toBe(2300);
    store.dispatch(sessionDisconnected("a"));
    expect(projectSessionTiming(timing(), 900000)?.idle).toBe(100);
  });
  it("rejects stale connection, foreign path and invalid snapshots without poisoning fresh observations", () => {
    const { apply, timing } = setup();
    apply(totals, { sessionPath: "/foreign" });
    apply(totals, { connectionGeneration: 0 });
    apply({ ...totals, wait: NaN });
    expect(timing().totals.wait).toBe(0);
    apply();
    expect(timing().totals.wait).toBe(200);
  });
  it("marks missing legacy coverage unavailable but accepts a later known measured zero", () => {
    const { apply, timing } = setup();
    apply(null);
    expect(timing().observed).toBe(false);
    const fresh = setup();
    fresh.apply({ idle: 0, wait: 0, stream: 0, tool: 0 });
    expect(fresh.timing().observed).toBe(true);
  });
  it("same-native capture carries already-covered totals without adding durable history twice", () => {
    const { store, apply, timing, at } = setup();
    apply();
    const baseline = captureSessionTiming(timing(), "a", "/saved/a", 1000, 7)!;
    store.dispatch(sessionConnecting("a"));
    store.dispatch(sessionConnected("a"));
    store.dispatch(
      piRpcSlice.actions.responseMeasurementReceived({
        sessionId: "a",
        receivedAt: 1000,
        measurement: measurementFixture({ generation: 7 }),
      }),
    );
    store.dispatch(recoveryTimingApplied(baseline));
    at(5000);
    store.dispatch(
      durableTimingReceived({
        sessionId: "a",
        sessionPath: "/saved/a",
        connectionGeneration: 2,
        totals: { ...totals, wait: 250 },
      }),
    );
    expect(timing().totals).toEqual({ ...totals, wait: 250 });
  });
});

describe("Unknown retained-Total remainder", () => {
  it("derives an honest residual and all-Unknown legacy without invented known zeros", () => {
    expect(timingBreakdown({ idle: 0, wait: 200, stream: 300, tool: 0 }, 1000)).toMatchObject({
      unknown: 500,
      shares: [0.2, 0.3, 0, 0, 0.5],
      mismatch: null,
    });
    expect(timingBreakdown(null, 1000)).toMatchObject({ unknown: 1000, shares: [0, 0, 0, 0, 1] });
  });
  it("keeps overrun values, suppresses invalid geometry and never invents Unknown from corrupt inputs", () => {
    expect(timingBreakdown({ idle: 0, wait: 200000, stream: 0, tool: 0 }, 100000)).toMatchObject({
      unknown: 0,
      shares: [1, 0, 0, 0, 0],
      mismatch: expect.stringContaining("100.0%"),
    });
    for (const total of [undefined, -1, Infinity, NaN])
      expect(timingBreakdown(null, total).unknown).toBeNull();
    expect(timingBreakdown({ ...totals, wait: NaN }, 1000)).toMatchObject({
      unknown: null,
      shares: null,
    });
    expect(timingBreakdown({ ...totals, wait: Number.MAX_SAFE_INTEGER }, 1000)).toMatchObject({
      unknown: null,
      shares: null,
    });
  });
});
