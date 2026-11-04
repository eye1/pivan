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
import { deriveSessionElapsed } from "../shared/piSessionStatus";
import { projectSessionTiming, type PiSessionTiming } from "../shared/piSessionTiming";
import { selectPiResponseMeasurementForSession } from "../features/session-interaction/state/piRpcSelectors";
import { createTestStore } from "./factories/store";
const labels = (measurement: PiResponseMeasurement, now = 1000) =>
  responseMeasurementLabels({ measurement, receivedAt: 1000 }, now);
const texts = (measurement: PiResponseMeasurement, now = 1000) =>
  labels(measurement, now).map((s) => s.text);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("session statistics scalar projection", () => {
  it("retains weighted rates and first-output average without overlapping duration descriptors", () => {
    const base = callStatisticsFixture();
    const statistics = {
      ...base,
      summary: {
        ...base.summary,
        pending: 0,
        completed: 4,
        failures: 1,
        interrupted: 0,
        firstMsSum: 2000,
        firstMeasuredCount: 2,
        rateMeasuredCount: 2,
      },
    };
    render(
      <CockpitCallStatistics
        statistics={statistics}
        cost={0.1}
        usage={{ input: 100, cacheRead: 300, cacheWrite: 100 }}
        elapsed={{ ms: 125_000, label: "2m 05s" }}
        timing={{
          totals: { idle: 78_000, wait: 3_660_000, stream: 37_600, tool: 999 },
          phase: null,
          boundaryAt: 1000,
          modelPhase: null,
          pendingIdle: null,
        }}
      />,
    );
    expect(statistics.summary.firstMsSum / statistics.summary.firstMeasuredCount).toBe(1000);
    expect(screen.queryByText("Measurement details")).toBeNull();
    expect(screen.getByText("1s")).toBeTruthy();
    expect(screen.queryByText("Total first")).toBeNull();
    expect(screen.queryByText("Response")).toBeNull();
    const widget = screen.getByLabelText("Session call statistics");
    expect(screen.getByText("Avg first").parentElement?.textContent).toBe("Avg first1s");
    expect(screen.getByText("Output").parentElement?.textContent).toBe("Output14.3 tok/s");
    expect(screen.getByText("Avg first").parentElement?.title).toBe(
      "Average wait for first output.",
    );
    expect(screen.getByText("Output").parentElement?.title).toBe(
      "Effective output speed, including initial wait and pauses.",
    );
    expect(widget.textContent).not.toMatch(/\b2\/[45]\b/);
    expect(
      Array.from(
        widget.querySelectorAll(
          ".cockpit-call-statistics-metrics dl > div, .cockpit-timing dl > div",
        ),
        (row) => [row.querySelector("dt")?.textContent, row.querySelector("dd")?.textContent],
      ),
    ).toEqual([
      ["Cost", "$0.10"],
      ["Cache hit", "60.0%"],
      ["Calls", "5"],
      ["Avg first", "1s"],
      ["Output", "14.3 tok/s"],
      ["Nohup calls", "—"],
      ["Total", "2m 05s"],
      ["Model wait", "1h 01m (96.9%)"],
      ["Model stream", "37s (1.0%)"],
      ["Tool execute", "0s (<0.1%)"],
      ["Idle", "1m 18s (2.1%)"],
    ]);
    expect(
      widget.querySelector(".cockpit-call-statistics-metrics h3, .cockpit-timing h3"),
    ).toBeNull();
    expect(widget.querySelector(".cockpit-context-composition h3")).toBeNull();
    expect(screen.getByRole("region", { name: "Context composition" })).toBeInTheDocument();
    expect(widget.querySelector(".cockpit-context-used")).toBeNull();
    expect(screen.getByRole("region", { name: "Context composition" })).toHaveAccessibleDescription(
      "Unavailable",
    );
    expect(widget.querySelector(".cockpit-timing-note")?.textContent).toContain(
      "Timing breakdown differs from total",
    );
    expect(widget.textContent).not.toContain("Observed attempts since collection began");
    expect(widget.querySelector(".cockpit-call-statistics-storage")).toBeNull();
    expect(document.querySelector("[aria-live]")).toBeNull();
  });
  it.each([
    [0, "0s"],
    [999, "0s"],
    [1250, "1s"],
    [37_600, "37s"],
    [59_999, "59s"],
    [60_000, "1m 00s"],
    [78_000, "1m 18s"],
    [125_000, "2m 05s"],
    [3_599_999, "59m 59s"],
    [3_600_000, "1h 00m"],
    [3_660_000, "1h 01m"],
  ])("retains the five timing/Total formats for %i ms as %s", (ms, label) => {
    const fixture = callStatisticsFixture();
    const statistics = {
      ...fixture,
      summary: { ...fixture.summary, firstMsSum: ms * fixture.summary.firstMeasuredCount },
    };
    const timing: PiSessionTiming = {
      totals: { idle: ms, wait: ms, stream: ms, tool: ms },
      phase: null,
      boundaryAt: 1000,
      modelPhase: null,
      pendingIdle: null,
    };
    const elapsed = deriveSessionElapsed([
      { type: "status", status: "connected", ts: 1000 },
      { type: "status", status: "idle", ts: 1000 + ms },
    ]);
    render(
      <CockpitCallStatistics
        statistics={statistics}
        timing={timing}
        elapsed={elapsed}
        cost={0.21}
      />,
    );
    expect(screen.getByText("Total").nextElementSibling?.textContent).toBe(label);
    for (const field of ["Idle", "Model wait", "Model stream", "Tool execute"]) {
      if (ms === 0) expect(screen.queryByText(field)).toBeNull();
      else expect(screen.getByText(field).nextElementSibling?.textContent).toBe(`${label} (25.0%)`);
    }
    expect(statistics.summary.firstMsSum / statistics.summary.firstMeasuredCount).toBe(ms);
    expect(projectSessionTiming(timing, 9999)).toEqual(timing.totals);
    expect(elapsed?.ms).toBe(ms);
    expect(screen.getByText("14.3 tok/s")).toBeTruthy();
    expect(screen.getByText("$0.21")).toBeTruthy();
    expect(screen.getByText("Calls").nextElementSibling?.textContent).toBe("5");
    expect(screen.getByText("Output").parentElement?.textContent).toBe("Output14.3 tok/s");
    expect(document.querySelector(".cockpit-call-statistics-storage")).toBeNull();
  });
  it.each([
    [0, "0s"],
    [49, "0s"],
    [50, "0.1s"],
    [999, "1s"],
    [1000, "1s"],
    [1250, "1.3s"],
    [37_600, "37.6s"],
    [59_949, "59.9s"],
    [59_950, "1m 00s"],
    [60_000, "1m 00s"],
    [68_400, "1m 08.4s"],
    [78_400, "1m 18.4s"],
    [3_599_949, "59m 59.9s"],
    [3_599_950, "1h 00m"],
    [3_600_000, "1h 00m"],
    [3_630_000, "1h 00m"],
    [3_660_000, "1h 01m"],
    [36_660_000, "10h 11m"],
  ])("renders Avg first %i ms as %s without mutating measurements", (ms, label) => {
    const fixture = callStatisticsFixture();
    const statistics = {
      ...fixture,
      summary: {
        ...fixture.summary,
        firstMsSum: ms * 2,
        firstMeasuredCount: 2,
        durationMsSum: Math.max(fixture.summary.durationMsSum, ms * 3),
      },
    };
    const before = structuredClone(statistics);
    render(<CockpitCallStatistics statistics={statistics} />);
    expect(screen.getByText("Avg first").nextElementSibling?.textContent).toBe(label);
    expect(statistics).toEqual(before);
  });
  it("rounds the arithmetic average, not individual samples, and distinguishes measured zero", () => {
    const fixture = callStatisticsFixture();
    const view = render(
      <CockpitCallStatistics
        statistics={{ ...fixture, summary: { ...fixture.summary, firstMsSum: 2501 } }}
      />,
    );
    expect(screen.getByText("Avg first").nextElementSibling?.textContent).toBe("1.3s");
    view.rerender(
      <CockpitCallStatistics
        statistics={{ ...fixture, summary: { ...fixture.summary, firstMsSum: 0 } }}
      />,
    );
    expect(screen.getByText("Avg first").nextElementSibling?.textContent).toBe("0s");
    view.rerender(
      <CockpitCallStatistics
        statistics={{
          ...fixture,
          summary: { ...fixture.summary, firstMsSum: 0, firstMeasuredCount: 0 },
        }}
      />,
    );
    expect(screen.getByText("Avg first").nextElementSibling?.textContent).toBe("—");
  });
  it("keeps every descriptor in order with unavailable values", () => {
    render(<CockpitCallStatistics />);
    const rows = screen
      .getByLabelText("Session call statistics")
      .querySelectorAll(".cockpit-call-statistics-metrics dl > div, .cockpit-timing dl > div");
    expect(Array.from(rows, (row) => row.querySelector("dt")?.textContent)).toEqual([
      "Cost",
      "Cache hit",
      "Calls",
      "Avg first",
      "Output",
      "Nohup calls",
      "Total",
      "Model wait",
      "Model stream",
      "Tool execute",
      "Idle",
      "Unknown",
    ]);
    for (const row of rows) {
      expect(row.querySelector("dd")?.textContent).toBe("—");
      expect(row.getAttribute("tabindex")).toBe("0");
    }
    expect(screen.queryByText("Cache hit rate")).toBeNull();
    expect(screen.queryByText("Total time")).toBeNull();
  });
  it("never projects coverage counts across partial, full, zero and missing measurement states or rerenders", () => {
    const fixture = callStatisticsFixture();
    const view = render(<CockpitCallStatistics statistics={fixture} />);
    const assertNoCoverage = (average: string) => {
      const widget = screen.getByLabelText("Session call statistics");
      expect(widget.textContent).not.toMatch(/\b2\/[45]\b/);
      expect(screen.getByText("Avg first").parentElement?.textContent).toBe(`Avg first${average}`);
      expect(screen.getByText("Output").parentElement?.textContent).toBe("Output14.3 tok/s");
    };
    assertNoCoverage("1.3s");
    const partial = {
      ...fixture,
      summary: {
        ...fixture.summary,
        pending: 0,
        retries: 0,
        failures: 1,
        interrupted: 0,
        completed: 4,
        firstMsSum: 2000,
        firstMeasuredCount: 2,
        rateMeasuredCount: 2,
      },
    };
    view.rerender(<CockpitCallStatistics statistics={partial} />);
    assertNoCoverage("1s");
    view.rerender(
      <CockpitCallStatistics
        statistics={{
          ...partial,
          summary: {
            ...partial.summary,
            firstMsSum: 4000,
            firstMeasuredCount: 4,
            rateMeasuredCount: 4,
          },
        }}
      />,
    );
    expect(screen.getByText("Avg first").parentElement?.textContent).toBe("Avg first1s");
    expect(screen.getByText("Output").parentElement?.textContent).toBe("Output14.3 tok/s");
    view.rerender(
      <CockpitCallStatistics
        statistics={{
          ...partial,
          summary: {
            ...partial.summary,
            firstMsSum: 0,
            firstMeasuredCount: 0,
            outputTokensSum: 0,
            rateDurationMsSum: 0,
            rateMeasuredCount: 0,
          },
        }}
      />,
    );
    expect(screen.getByText("Avg first").parentElement?.textContent).toBe("Avg first—");
    expect(screen.getByText("Output").parentElement?.textContent).toBe("Output—");
    view.rerender(<CockpitCallStatistics />);
    expect(screen.getByText("Avg first").parentElement?.textContent).toBe("Avg first—");
    expect(screen.getByText("Output").parentElement?.textContent).toBe("Output—");
  });
  it("keeps empty, missing and valid zero usage distinct without a persistence caption", () => {
    const fixture = callStatisticsFixture();
    const empty = { ...fixture, summary: { ...fixture.summary, outputTokensSum: 0 } };
    const view = render(<CockpitCallStatistics statistics={empty} />);
    expect(screen.getByText("0.0 tok/s")).toBeTruthy();
    view.rerender(
      <CockpitCallStatistics
        statistics={{
          ...fixture,
          persistence: "unavailable",
          summary: {
            ...fixture.summary,
            outputTokensSum: 0,
            rateDurationMsSum: 0,
            rateMeasuredCount: 0,
          },
        }}
      />,
    );
    expect(screen.queryByText("0.0 tok/s")).toBeNull();
    expect(screen.queryByText("Unsaved")).toBeNull();
    expect(document.querySelector(".cockpit-call-statistics-storage")).toBeNull();
    expect(screen.getByText("Calls").parentElement?.textContent).toBe("Calls5");
    view.rerender(<CockpitCallStatistics />);
    expect(document.querySelector(".cockpit-call-statistics-metrics")).not.toHaveTextContent(
      "Unavailable",
    );
    expect(screen.getByRole("region", { name: "Context composition" })).toHaveTextContent(
      "Unavailable",
    );
    expect(screen.getByText("Calls").nextElementSibling?.textContent).toBe("—");
  });
  it.each(["saved", "loading", "ephemeral", "unavailable"] as const)(
    "omits status markup, tooltip and focus target across %s/restored transitions",
    (persistence) => {
      const view = render(<CockpitCallStatistics />);
      const assertMetricsOnly = (calls: string) => {
        const metrics = document.querySelector(".cockpit-call-statistics-metrics")!;
        expect(metrics.children).toHaveLength(1);
        const primary = metrics.querySelector("dl")!;
        expect(primary.children).toHaveLength(6);
        expect(Array.from(primary.querySelectorAll("dt"), (entry) => entry.textContent)).toEqual([
          "Cost",
          "Cache hit",
          "Calls",
          "Avg first",
          "Output",
          "Nohup calls",
        ]);
        expect(metrics.querySelectorAll('[tabindex="0"]')).toHaveLength(6);
        expect(metrics.querySelector(".cockpit-call-statistics-storage")).toBeNull();
        expect(metrics.textContent).not.toMatch(/Saved|Restored|Saving|Ephemeral|Unavailable/);
        expect(
          metrics.querySelector('[title*="saved summary"], [title*="Collection unavailable"]'),
        ).toBeNull();
        expect(screen.getByText("Calls").nextElementSibling?.textContent).toBe(calls);
      };
      assertMetricsOnly("—");
      for (const restored of [false, true]) {
        const statistics = callStatisticsFixture({ persistence, restored });
        const before = structuredClone(statistics);
        view.rerender(<CockpitCallStatistics statistics={statistics} />);
        assertMetricsOnly("5");
        expect(statistics).toEqual(before);
        for (const row of document.querySelectorAll<HTMLElement>(
          '.cockpit-call-statistics-metrics [tabindex="0"]',
        )) {
          row.focus();
          expect(document.activeElement).toBe(row);
          expect(row.title).not.toBe("");
        }
        view.rerender(<CockpitCallStatistics />);
        assertMetricsOnly("—");
      }
    },
  );
  it("rejects malformed/inconsistent scalars, preserves legacy live facts and isolates session identity", () => {
    const good = callStatisticsFixture();
    expect(validResponseMeasurement(measurementFixture({ callStatistics: good }))).toBe(true);
    for (const summary of [
      { ...good.summary, calls: 9 },
      { ...good.summary, firstMsSum: NaN },
      { ...good.summary, rateDurationMsSum: 0 },
      { ...good.summary, pending: 2 },
      { ...good.summary, rateMeasuredCount: 3 },
    ]) {
      expect(
        validResponseMeasurement(measurementFixture({ callStatistics: { ...good, summary } })),
      ).toBe(false);
    }
    expect(validResponseMeasurement(measurementFixture())).toBe(true);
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
    // Native restore may win the race with frontend get_state path projection.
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

describe("response delivery measurement projection", () => {
  it("accepts tool-phase facts but projects only unchanged Last throughput, never a fallback chip", () => {
    const tools = measurementFixture({ phase: "tools" });
    expect(validResponseMeasurement(tools)).toBe(true);
    expect(texts(tools)).toEqual(["Last 20 tok/s"]);
    expect(texts({ ...tools, completed: null })).toEqual(["Last —"]);
    expect(
      texts({ ...tools, completed: { attempt: 1, durationMs: 5000, outputTokens: 0 } }),
    ).toEqual(["Last 0 tok/s"]);
    expect(texts(tools, 62000)).toEqual(["Last 20 tok/s"]);
  });
  it("separates live BPE estimates, full-response averages, first wait and silence decay", () => {
    const m = measurementFixture();
    for (const lastMs of [null, 0, 1500]) {
      expect(
        labels(measurementFixture({ lastMs })).some(({ text, title }) =>
          `${text} ${title}`.includes("Gap"),
        ),
      ).toBe(false);
    }
    expect(texts(m)).toEqual(["Live ~20 tok/s", "First 2.0s"]);
    expect(texts(m, 6000)).toEqual(["Live ~0 tok/s", "First 2.0s"]);
    for (const now of [900, 62000]) {
      expect(texts(m, now)).toEqual(["First 2.0s", "Last 20 tok/s"]);
    }
    expect(
      texts(measurementFixture({ phase: "waiting", samples: [], firstMs: null, lastMs: null })),
    ).toEqual(["Wait 4.5s", "Last 20 tok/s"]);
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
      texts(
        measurementFixture({
          phase: "idle",
          completed: { attempt: 1, durationMs: 5000, outputTokens: 0 },
        }),
      ),
    ).toContain("Last 0 tok/s");
    expect(
      texts(
        measurementFixture({
          phase: "idle",
          completed: { attempt: 1, durationMs: 0, outputTokens: 10 },
        }),
      ),
    ).toContain("Last —");
    expect(
      texts(
        measurementFixture({
          phase: "idle",
          completed: { attempt: 1, durationMs: 5000, outputTokens: null },
        }),
      ),
    ).toContain("Last —");
    expect(validResponseMeasurement(measurementFixture({ elapsedMs: NaN }))).toBe(false);
    expect(
      validResponseMeasurement(measurementFixture({ samples: [{ atMs: 0, tokens: -1 }] })),
    ).toBe(false);
  });
  it("uses rate availability, not phase, positivity or completed usage, to choose Live versus Last", () => {
    for (const completed of [null, { attempt: 1, durationMs: 5000, outputTokens: null }]) {
      expect(texts(measurementFixture({ completed }))).toEqual(["Live ~20 tok/s", "First 2.0s"]);
      expect(texts(measurementFixture({ phase: "unavailable", completed }))).toEqual(["Last —"]);
    }
    for (const tokens of [0, 1]) {
      expect(
        texts(
          measurementFixture({
            samples: [
              { atMs: 0, tokens: 0 },
              { atMs: 4000, tokens },
            ],
          }),
        ),
      ).toEqual(["Live ~0 tok/s", "First 2.0s"]);
    }
    expect(texts(measurementFixture({ phase: "unavailable" }))).toEqual(["Last 20 tok/s"]);
    expect(texts(measurementFixture({ samples: [] }))).toEqual(["First 2.0s", "Last 20 tok/s"]);
    expect(texts(measurementFixture({ firstMs: null, lastMs: null, samples: [] }))).toEqual([
      "Wait 4.5s",
      "Last 20 tok/s",
    ]);
    expect(
      texts(
        measurementFixture({
          elapsedMs: 0,
          firstMs: 0,
          lastMs: 0,
          samples: [{ atMs: 0, tokens: 0 }],
        }),
      ),
    ).toEqual(["First 0.0s", "Last 20 tok/s"]);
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
  it("retains Session shared indicators and ages without provider events", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const metrics = {
      currentModel: "fixture/model",
      currentThinkingLevel: "high",
      contextPct: 42,
      turnCount: 3,
      sessionCost: 0.21,
    };
    const elapsed = { label: "5s", ms: 5000 };
    const measurement = { measurement: measurementFixture(), receivedAt: 1000 };
    const view = render(
      <PiHarnessStatusBar
        {...metrics}
        status="running"
        isCompacting={false}
        compactionLabel={null}
        elapsed={elapsed}
        measurement={measurement}
        onOpenModelPicker={vi.fn()}
        onOpenThinkingPicker={vi.fn()}
      />,
    );
    expect(screen.getByText("Live ~20 tok/s")).toBeTruthy();
    expect(screen.queryByText(/^Last /)).toBeNull();
    expect(screen.getByText("fixture/model")).toBeTruthy();
    expect(screen.getByText("Think: high")).toBeTruthy();
    expect(screen.getByText("Elapsed 5s")).toBeTruthy();
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText("Live ~0 tok/s")).toBeTruthy();
    expect(screen.queryByText(/^Gap /)).toBeNull();
    expect(screen.queryByText(/^Last /)).toBeNull();
    for (const phase of ["tools", "idle", "waiting", "streaming"] as const) {
      view.rerender(
        <PiHarnessStatusBar
          {...metrics}
          status="running"
          isCompacting={false}
          compactionLabel={null}
          elapsed={elapsed}
          measurement={{
            measurement: measurementFixture({
              phase,
              ...(phase === "waiting" ? { firstMs: null, lastMs: null, samples: [] } : {}),
            }),
            receivedAt: Date.now(),
          }}
          onOpenModelPicker={vi.fn()}
          onOpenThinkingPicker={vi.fn()}
        />,
      );
      if (phase === "streaming") {
        expect(screen.getByText("Live ~20 tok/s")).toBeTruthy();
        expect(screen.queryByText(/^Last /)).toBeNull();
      } else {
        expect(screen.queryByText(/^Live /)).toBeNull();
        expect(screen.getByText("Last 20 tok/s").closest("details")).toHaveTextContent(
          "including first-output wait",
        );
      }
      if (phase === "waiting") expect(screen.getByText("Wait 4.5s")).toBeTruthy();
    }
    act(() => vi.advanceTimersByTime(60_250));
    expect(screen.queryByText(/^Live /)).toBeNull();
    expect(screen.queryByText(/^Gap /)).toBeNull();
    expect(screen.getByText("Last 20 tok/s")).toBeTruthy();
    expect(document.querySelector("[aria-live]")).toBeNull();
  });
});
