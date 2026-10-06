import { act, render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  responseMeasurementLabels,
  validResponseMeasurement,
  type PiResponseMeasurement,
} from "../shared/piResponseMeasurement";
import {
  piRpcSlice,
  sessionConnecting,
  sessionConnected,
  responseMeasurementReceived,
  clearActivity,
  sessionDisconnected,
  sessionPathUpdated,
  turnAborted,
} from "../features/session-interaction/state/piRpcSlice";
import { SessionIndicatorSet } from "../features/session-interaction/ui/SessionIndicatorSet";

import { measurementFixture } from "./factories/piResponseMeasurement";
const texts = (measurement: PiResponseMeasurement, now = 1000) =>
  responseMeasurementLabels({ measurement, receivedAt: 1000 }, now).map((s) => s.text);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("response delivery measurement projection", () => {
  it("separates live BPE estimates, full-response averages, first wait and silence decay", () => {
    const m = measurementFixture();
    expect(texts(m)).toEqual(["Live ~20 tok/s", "First 2.0s", "Gap 0.5s", "Last 20 tok/s"]);
    expect(texts(m, 6000)).toEqual(["Live ~0 tok/s", "First 2.0s", "Gap 5.5s", "Last 20 tok/s"]);
    expect(texts(m, 62000)).toContain("Gap —");
    expect(texts(m, 900)).toContain("Live —");
    expect(
      texts(measurementFixture({ phase: "waiting", samples: [], firstMs: null, lastMs: null })),
    ).toEqual(["Live —", "Wait 4.5s", "Last 20 tok/s"]);
  });
  it("never labels missing usage as zero, retries as rate limits, or tool time as low throughput", () => {
    for (const phase of ["tools", "compacting", "retrying", "idle"] as const) {
      expect(texts(measurementFixture({ phase })).join(" ")).not.toContain("Live ~");
      expect(texts(measurementFixture({ phase }))).toContain("Last 20 tok/s");
    }
    expect(
      texts(
        measurementFixture({
          phase: "retrying",
          retryAttempt: 2,
          retryDelayMs: 1000,
          rateLimited: true,
        }),
      ),
    ).toContain("Retrying #2 · 1.0s · Rate limited");
    expect(texts(measurementFixture({ phase: "retrying" })).join(" ")).not.toContain(
      "Rate limited",
    );
    expect(
      texts(measurementFixture({ completed: { attempt: 1, durationMs: 5000, outputTokens: 0 } })),
    ).toContain("Last 0 tok/s");
    expect(
      texts(measurementFixture({ completed: { attempt: 1, durationMs: 0, outputTokens: 10 } })),
    ).toContain("Last —");
    expect(
      texts(
        measurementFixture({ completed: { attempt: 1, durationMs: 5000, outputTokens: null } }),
      ),
    ).toContain("Last —");
    expect(validResponseMeasurement(measurementFixture({ elapsedMs: NaN }))).toBe(false);
    expect(
      validResponseMeasurement(measurementFixture({ samples: [{ atMs: 0, tokens: -1 }] })),
    ).toBe(false);
  });
  it("owns transient facts per connected identity, rejects duplicates/foreign input and preserves clear", () => {
    const reduce = piRpcSlice.reducer;
    let state = reduce(undefined, sessionConnecting("s1"));
    state = reduce(state, sessionConnected("s1"));
    const fact = { sessionId: "s1", measurement: measurementFixture(), receivedAt: 1000 };
    state = reduce(state, responseMeasurementReceived(fact));
    state = reduce(
      state,
      responseMeasurementReceived({ ...fact, measurement: measurementFixture({ phase: "tools" }) }),
    );
    expect(state.sessions.s1.responseMeasurement?.measurement.phase).toBe("streaming");
    state = reduce(state, responseMeasurementReceived({ ...fact, sessionId: "foreign" }));
    expect(state.sessions.foreign).toBeUndefined();
    state = reduce(state, clearActivity("s1"));
    expect(state.sessions.s1.responseMeasurement).toEqual({
      measurement: fact.measurement,
      receivedAt: 1000,
    });
    state = reduce(state, turnAborted("s1"));
    expect(state.sessions.s1.responseMeasurement?.measurement.phase).toBe("idle");
    state = reduce(state, sessionPathUpdated({ sessionId: "s1", sessionPath: "old" }));
    state = reduce(state, sessionPathUpdated({ sessionId: "s1", sessionPath: "new" }));
    expect(state.sessions.s1.responseMeasurement).toBeUndefined();
    state = reduce(state, responseMeasurementReceived(fact));
    state = reduce(state, sessionDisconnected("s1"));
    state = reduce(state, responseMeasurementReceived(fact));
    expect(state.sessions.s1.responseMeasurement).toBeUndefined();
  });
  it.each(["status-bar", "general-row"] as const)(
    "renders the shared %s indicators and ages without provider events",
    (variant) => {
      vi.useFakeTimers();
      vi.setSystemTime(1000);
      render(
        <SessionIndicatorSet
          currentModel="fixture/model"
          currentThinkingLevel="high"
          contextPct={42}
          turnCount={3}
          sessionCost={0.21}
          elapsed={{ label: "5s", ms: 5000 }}
          variant={variant}
          measurement={{ measurement: measurementFixture(), receivedAt: 1000 }}
        />,
      );
      expect(screen.getByText("Live ~20 tok/s")).toBeTruthy();
      expect(screen.getByText("Last 20 tok/s").title).toContain("including first-output wait");
      expect(screen.getByText("fixture/model")).toBeTruthy();
      expect(screen.getByText("Think: high")).toBeTruthy();
      act(() => vi.advanceTimersByTime(5000));
      expect(screen.getByText("Live ~0 tok/s")).toBeTruthy();
      expect(screen.getByText("Gap 5.5s")).toBeTruthy();
      expect(document.querySelector("[aria-live]")).toBeNull();
    },
  );
});
