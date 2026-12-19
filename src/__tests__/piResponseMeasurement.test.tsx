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
import { PiHarnessStatusBar } from "../features/session-interaction/ui/PiHarnessStatusBar";
import { measurementFixture, callStatisticsFixture } from "./factories/piResponseMeasurement";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { deriveSessionRangeElapsed } from "../shared/piSessionStatus";
import { projectSessionTiming, type PiSessionTiming } from "../shared/piSessionTiming";
import { selectPiResponseMeasurementForSession } from "../features/session-interaction/state/piRpcSelectors";
import { createTestStore } from "./factories/store";
const labels = (measurement: PiResponseMeasurement, now = 1000) =>
  responseMeasurementLabels({ measurement, receivedAt: 1000 }, now);
const texts = (measurement: PiResponseMeasurement, now = 1000) =>
  labels(measurement, now).map((s) => s.text);
const metric = (name: string) => screen.getByText(name).nextElementSibling?.textContent;
function statistics(firstMsSum = 2500, firstMeasuredCount = 2) {
  const fixture = callStatisticsFixture();
  return {
    ...fixture,
    summary: { ...fixture.summary, answer: { firstMsSum, firstMeasuredCount } },
  };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("session statistics scalar projection", () => {
  it("preserves metric order and uses corrected first-output waits", () => {
    const fixture = statistics(2000);
    fixture.summary.firstMsSum = 7000;
    const before = structuredClone(fixture);
    render(
      <CockpitCallStatistics
        statistics={fixture}
        cost={0.1}
        usage={{ input: 100, cacheRead: 300, cacheWrite: 100 }}
        elapsed={{ ms: 125000, label: "2m 05s" }}
        timing={{
          totals: { idle: 78000, wait: 3660000, stream: 37600, tool: 999 },
          phase: null,
          boundaryAt: 1000,
          modelPhase: null,
          pendingIdle: null,
        }}
      />,
    );
    expect(metric("Avg first")).toBe("1s");
    expect(metric("Cost")).toBe("$0.10");
    expect(metric("Cache hit")).toBe("60.0%");
    expect(
      Array.from(
        document.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
        (n) => n.textContent,
      ),
    ).toEqual([
      "Cost",
      "Cache hit",
      "Calls",
      "Avg first",
      "Nohup calls",
      "Total",
      "Model wait",
      "Model stream",
      "Operator wait",
    ]);
    expect(metric("Model wait")).toBe("1h 01m");
    expect(metric("Model stream")).toBe("37s");
    expect(metric("Operator wait")).toBe("1m 18s");
    expect(document.querySelector(".cockpit-timing-note")).toHaveTextContent(
      "Timing breakdown differs from total",
    );
    expect(screen.getByText("Avg first").parentElement?.title).toContain("thinking");
    expect(screen.getByRole("region", { name: "Context composition" })).toHaveAccessibleDescription(
      "Unavailable",
    );
    expect(document.querySelector("[aria-live]")).toBeNull();
    expect(fixture).toEqual(before);
  });
  it.each([
    [0, "0s"],
    [999, "0s"],
    [1250, "1s"],
    [37600, "37s"],
    [59999, "59s"],
    [60000, "1m 00s"],
    [78000, "1m 18s"],
    [125000, "2m 05s"],
    [3599999, "59m 59s"],
    [3600000, "1h 00m"],
    [3660000, "1h 01m"],
  ] as const)("retains Total and category format %i = %s", (ms, label) => {
    const timing: PiSessionTiming = {
      totals: { idle: ms, wait: ms, stream: ms, tool: ms },
      phase: null,
      boundaryAt: 1000,
      modelPhase: null,
      pendingIdle: null,
    };
    const elapsed = deriveSessionRangeElapsed({
      sessionId: null,
      stopMessageId: null,
      complete: true,
      activityCount: 2,
      startMs: 1000,
      endMs: 1000 + ms,
    });
    render(
      <CockpitCallStatistics
        statistics={statistics()}
        timing={timing}
        elapsed={elapsed}
        cost={0.21}
      />,
    );
    expect(metric("Total")).toBe(label);
    for (const field of ["Operator wait", "Model wait", "Model stream", "Tool execute"]) {
      if (ms < 2000) expect(screen.queryByText(field)).toBeNull();
      else expect(metric(field)).toBe(label);
    }
    expect(projectSessionTiming(timing, 9999)).toEqual(timing.totals);
    expect(elapsed?.ms).toBe(ms);
    expect(metric("Cost")).toBe("$0.21");
    expect(metric("Calls")).toBe("5");
  });
  it.each([
    [0, "0s"],
    [49, "0s"],
    [50, "0.1s"],
    [999, "1s"],
    [1000, "1s"],
    [1250, "1.3s"],
    [37600, "37.6s"],
    [59949, "59.9s"],
    [59950, "1m 00s"],
    [60000, "1m 00s"],
    [68400, "1m 08.4s"],
    [78400, "1m 18.4s"],
    [3599949, "59m 59.9s"],
    [3599950, "1h 00m"],
    [3600000, "1h 00m"],
    [3630000, "1h 00m"],
    [3660000, "1h 01m"],
    [36660000, "10h 11m"],
  ] as const)("rounds corrected Avg first %i = %s without mutating facts", (ms, label) => {
    const value = statistics(ms * 2);
    const before = structuredClone(value);
    render(<CockpitCallStatistics statistics={value} />);
    expect(metric("Avg first")).toBe(label);
    expect(value).toEqual(before);
  });
  it("averages matching sums and distinguishes measured zero, missing and legacy", () => {
    const view = render(<CockpitCallStatistics statistics={statistics(2501)} />);
    expect(metric("Avg first")).toBe("1.3s");
    view.rerender(<CockpitCallStatistics statistics={statistics(0, 2)} />);
    expect(metric("Avg first")).toBe("0s");
    view.rerender(<CockpitCallStatistics statistics={statistics(0, 0)} />);
    expect(metric("Avg first")).toBe("—");
    const legacy = callStatisticsFixture();
    delete legacy.summary.answer;
    view.rerender(<CockpitCallStatistics statistics={legacy} />);
    expect(metric("Calls")).toBe("5");
    expect(metric("Avg first")).toBe("—");
    view.rerender(<CockpitCallStatistics />);
    for (const row of document.querySelectorAll(
      ".cockpit-call-statistics-metrics dl > div, .cockpit-timing dl > div",
    )) {
      expect(row.querySelector("dd")?.textContent).toBe("—");
      expect(row.getAttribute("tabindex")).toBe("0");
    }
  });
  it.each(["saved", "loading", "ephemeral", "unavailable"] as const)(
    "keeps scalar order/focus and hides persistence captions for %s",
    (persistence) => {
      const view = render(<CockpitCallStatistics />);
      for (const restored of [false, true]) {
        const value = statistics();
        value.persistence = persistence;
        value.restored = restored;
        const before = structuredClone(value);
        view.rerender(<CockpitCallStatistics statistics={value} />);
        const metrics = document.querySelector(".cockpit-call-statistics-metrics")!;
        expect(metrics.children).toHaveLength(1);
        expect(Array.from(metrics.querySelectorAll("dt"), (n) => n.textContent)).toEqual([
          "Cost",
          "Cache hit",
          "Calls",
          "Avg first",
          "Nohup calls",
        ]);
        expect(metrics.querySelectorAll('[tabindex="0"]')).toHaveLength(5);
        expect(metrics.textContent).not.toMatch(
          /Saved|Restored|Saving|Ephemeral|Unavailable|pending|Retries|Failures|2\/4/,
        );
        for (const row of metrics.querySelectorAll<HTMLElement>('[tabindex="0"]')) {
          row.focus();
          expect(document.activeElement).toBe(row);
          expect(row.title).not.toBe("");
        }
        expect(value).toEqual(before);
        view.rerender(<CockpitCallStatistics />);
        expect(metric("Calls")).toBe("—");
      }
    },
  );
  it("rejects inconsistent raw and corrected scalars and preserves per-session identity", () => {
    const good = callStatisticsFixture();
    expect(validResponseMeasurement(measurementFixture({ callStatistics: good }))).toBe(true);
    for (const summary of [
      { ...good.summary, calls: 9 },
      { ...good.summary, firstMsSum: NaN },
      { ...good.summary, pending: 2 },
      { ...good.summary, answer: { ...good.summary.answer!, firstMeasuredCount: 99 } },
    ])
      expect(
        validResponseMeasurement(measurementFixture({ callStatistics: { ...good, summary } })),
      ).toBe(false);
    const store = createTestStore();
    for (const id of ["s1", "s2"]) {
      store.dispatch(sessionConnecting(id));
      store.dispatch(sessionConnected(id));
    }
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "s1",
        measurement: measurementFixture({ callStatistics: good }),
        receivedAt: 1000,
      }),
    );
    const selected = selectPiResponseMeasurementForSession(store.getState(), "s1");
    expect(selected?.measurement.callStatistics).toEqual(good);
    expect(selectPiResponseMeasurementForSession(store.getState(), "s1")).toBe(selected);
    expect(selectPiResponseMeasurementForSession(store.getState(), "s2")).toBeNull();
    store.dispatch(clearActivity("s1"));
    expect(
      selectPiResponseMeasurementForSession(store.getState(), "s1")?.measurement.callStatistics,
    ).toEqual(good);
    store.dispatch(sessionPathUpdated({ sessionId: "s1", sessionPath: "old" }));
    store.dispatch(sessionPathUpdated({ sessionId: "s1", sessionPath: "different" }));
    expect(selectPiResponseMeasurementForSession(store.getState(), "s1")).toBeNull();
    const restored = { ...good, sessionPath: "/restored.jsonl" };
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "s1",
        measurement: measurementFixture({ sequence: 2, callStatistics: restored }),
        receivedAt: 2000,
      }),
    );
    store.dispatch(sessionPathUpdated({ sessionId: "s1", sessionPath: "/restored.jsonl" }));
    expect(
      selectPiResponseMeasurementForSession(store.getState(), "s1")?.measurement.callStatistics,
    ).toEqual(restored);
  });
});

describe("response timing projection", () => {
  it("ages Wait through thinking and freezes First after observed output", () => {
    const native = { generation: 1, outputActive: undefined, outputElapsedMs: undefined };
    const thinking = measurementFixture({
      ...native,
      firstMs: null,
      modelOutput: { subtype: "thinking" },
    });
    expect(validResponseMeasurement(thinking)).toBe(true);
    expect(texts(thinking)).toEqual(["Wait 4.5s"]);
    expect(texts(thinking, 2000)).toEqual(["Wait 5.5s"]);
    for (const now of [900, 62000]) expect(texts(thinking, now)).toEqual(["Wait —"]);
    expect(labels(thinking)[0].title).toContain("first text");
    const first = measurementFixture({
      ...native,
      modelOutput: { subtype: "arguments" },
      elapsedMs: 14500,
      firstMs: 12000,
    });
    expect(validResponseMeasurement(first)).toBe(true);
    for (const now of [900, 1000, 6000, 62000]) expect(texts(first, now)).toEqual(["First 12.0s"]);
    expect(
      texts(
        measurementFixture({
          ...native,
          modelOutput: { subtype: "text" },
          elapsedMs: 0,
          firstMs: 0,
        }),
      ),
    ).toEqual(["First 0.0s"]);
  });
  it("does not present legacy any-output timing as First", () => {
    const legacy = measurementFixture({ outputElapsedMs: undefined, outputActive: undefined });
    expect(validResponseMeasurement(legacy)).toBe(true);
    expect(texts(legacy)).toEqual(["Wait 4.5s"]);
  });
  it("projects retry and compaction facts, not a phase label without a clock", () => {
    for (const phase of ["tools", "compacting", "retrying", "idle", "unavailable"] as const) {
      const expected =
        phase === "compacting" ? ["Compacting"] : phase === "retrying" ? ["Retrying"] : [];
      expect(texts(measurementFixture({ phase }))).toEqual(expected);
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
    ).toEqual(["Retrying #2 · 1.0s · Rate limited"]);
    expect(validResponseMeasurement(measurementFixture({ elapsedMs: NaN }))).toBe(false);
    expect(validResponseMeasurement(measurementFixture({ outputElapsedMs: 5000 }))).toBe(false);
  });
  it("rejects duplicate/foreign/disconnected observations, preserves clear and resets identity", () => {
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
  it("retains adjacent Session indicators and visibility-aware aging without provider events", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.setSystemTime(1000);
    const props = {
      currentModel: "fixture/model",
      currentThinkingLevel: "high",
      contextPct: 42,
      turnCount: 3,
      sessionCost: 0.21,
      status: "running",
      isCompacting: false,
      compactionLabel: null,
      elapsed: { label: "5s", ms: 5000 },
      onOpenModelPicker: vi.fn(),
      onOpenThinkingPicker: vi.fn(),
    };
    const view = render(
      <PiHarnessStatusBar
        {...props}
        measurement={{ measurement: measurementFixture(), receivedAt: 1000 }}
      />,
    );
    expect(screen.getByText("First 2.0s")).toBeTruthy();
    for (const text of ["fixture/model", "Think: high", "Elapsed 5s"])
      expect(screen.getByText(text)).toBeTruthy();
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText("First 2.0s")).toBeTruthy();
    for (const phase of ["tools", "idle", "waiting", "streaming"] as const) {
      view.rerender(
        <PiHarnessStatusBar
          {...props}
          measurement={{
            measurement: measurementFixture({
              phase,
              ...(phase === "waiting" ? { firstMs: null } : {}),
            }),
            receivedAt: Date.now(),
          }}
        />,
      );
      if (phase === "streaming") {
        expect(screen.getByText("First 2.0s")).toBeTruthy();
      } else {
        expect(screen.queryByText(/^First /)).toBeNull();
      }
      if (phase === "waiting") expect(screen.getByText("Wait 4.5s")).toBeTruthy();
    }
    view.rerender(
      <PiHarnessStatusBar
        {...props}
        measurement={{
          measurement: measurementFixture({ phase: "waiting", firstMs: null }),
          receivedAt: Date.now(),
        }}
      />,
    );
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText("Wait 5.5s")).toBeTruthy();
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText("Wait —")).toBeTruthy();
    expect(document.querySelector("[aria-live]")).toBeNull();
  });
});
