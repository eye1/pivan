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
function statistics(
  firstMsSum = 2500,
  firstMeasuredCount = 2,
  outputTokensSum = 100,
  outputMsSum = 7000,
  rateMeasuredCount = 2,
) {
  const fixture = callStatisticsFixture();
  return {
    ...fixture,
    summary: {
      ...fixture.summary,
      answer: { firstMsSum, firstMeasuredCount, outputTokensSum, outputMsSum, rateMeasuredCount },
      text: { outputTokensSum, outputMsSum, rateMeasuredCount },
    },
  };
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("session statistics scalar projection", () => {
  it("preserves other metrics/order but never mixes legacy text or provider sums into Output", () => {
    const fixture = statistics(2000);
    fixture.summary.firstMsSum = 7000; // legacy any-output data must not drive Avg first
    fixture.summary.outputTokensSum = 99999; // provider output must not drive Output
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
    expect(metric("Output")).toBe("—");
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
      "Output",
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
    expect(screen.getByText("Output").parentElement?.title).toContain(
      "Estimated speed of measurable streamed",
    );
    expect(screen.getByRole("region", { name: "Context composition" })).toHaveAccessibleDescription(
      "Unavailable",
    );
    expect(document.querySelector(".cockpit-call-statistics-storage, [aria-live]")).toBeNull();
    expect(screen.queryByText("Total first")).toBeNull();
    expect(screen.queryByText("Response")).toBeNull();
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
    expect(metric("Output")).toBe("—"); // Legacy unpaired population, including zero-ms cases.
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
    view.rerender(<CockpitCallStatistics statistics={statistics(0, 2, 0)} />);
    expect(metric("Avg first")).toBe("0s");
    expect(metric("Output")).toBe("—"); // Old text zero is not matched new-basis zero.
    view.rerender(<CockpitCallStatistics statistics={statistics(0, 0, 0, 0, 0)} />);
    expect(metric("Avg first")).toBe("—");
    expect(metric("Output")).toBe("—");
    const legacy = callStatisticsFixture();
    delete legacy.summary.answer;
    delete legacy.summary.text;
    view.rerender(<CockpitCallStatistics statistics={legacy} />);
    expect(metric("Calls")).toBe("5");
    expect(metric("Avg first")).toBe("—");
    expect(metric("Output")).toBe("—");
    view.rerender(<CockpitCallStatistics />);
    for (const row of document.querySelectorAll(
      ".cockpit-call-statistics-metrics dl > div, .cockpit-timing dl > div",
    )) {
      expect(row.querySelector("dd")?.textContent).toBe("—");
      expect(row.getAttribute("tabindex")).toBe("0");
    }
    expect(screen.queryByText("Cache hit rate")).toBeNull();
    expect(screen.queryByText("Total time")).toBeNull();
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
          "Output",
          "Nohup calls",
        ]);
        expect(metrics.querySelectorAll('[tabindex="0"]')).toHaveLength(6);
        expect(metrics.textContent).not.toMatch(
          /Saved|Restored|Saving|Ephemeral|Unavailable|pending|Retries|Failures|2\/4/,
        );
        expect(metrics.querySelector(".cockpit-call-statistics-storage")).toBeNull();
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
  it("keeps weighted Output independent of Session presentation across unequal completed calls", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("weighted"));
    store.dispatch(sessionConnected("weighted"));
    const publish = (
      sequence: number,
      phase: PiResponseMeasurement["phase"],
      tokens: number,
      ms: number,
      count: number,
    ) => {
      const aggregate = statistics(2500, 2, tokens, ms, count);
      aggregate.summary.durationMsSum = 20000;
      aggregate.restored = false;
      const measurement = measurementFixture({
        sequence,
        phase,
        generation: 7,
        attempt: count + (phase === "waiting" || phase === "streaming" ? 1 : 0),
        callStatistics: aggregate,
        modelOutput: {
          rateBasis: "nativeDelivery",
          finalizedTokens: tokens,
          activeTokens: 0,
          finalizedAttempts: count,
          complete: true,
          subtype: null,
          decode: { basis: "nativeChunks", tokens, elapsedMs: ms },
        },
      });
      expect(validResponseMeasurement(measurement)).toBe(true);
      store.dispatch(
        responseMeasurementReceived({ sessionId: "weighted", measurement, receivedAt: 1000 }),
      );
      return selectPiResponseMeasurementForSession(store.getState(), "weighted")!;
    };
    const first = publish(1, "idle", 100, 1000, 1);
    const renderBoth = (observation: typeof first, showSession = true) => (
      <>
        {showSession && (
          <PiHarnessStatusBar
            currentModel="fixture"
            currentThinkingLevel="high"
            status="idle"
            isCompacting={false}
            compactionLabel={null}
            measurement={observation}
            contextPct={0}
            turnCount={0}
            sessionCost={null}
            elapsed={null}
            onOpenModelPicker={vi.fn()}
            onOpenThinkingPicker={vi.fn()}
          />
        )}
        <CockpitCallStatistics
          statistics={observation.measurement.callStatistics}
          timing={{
            totals: {
              idle: 0,
              wait: 0,
              stream: observation.measurement.modelOutput!.finalizedAttempts === 1 ? 1000 : 10000,
              tool: 0,
              split: {
                thinking: 0,
                text: 0,
                arguments:
                  observation.measurement.modelOutput!.finalizedAttempts === 1 ? 1000 : 10000,
              },
            },
            outputGeneration: 7,
            phase: null,
            boundaryAt: 1000,
            modelPhase: null,
            pendingIdle: null,
          }}
          timingPresentation={{ measurement: observation.measurement }}
        />
      </>
    );
    const view = render(renderBoth(first));
    expect(metric("Output")).toBe("100 tok/s");
    expect(screen.queryByText(/^Last /)).toBeNull();
    const waiting = publish(2, "waiting", 100, 1000, 1);
    view.rerender(renderBoth(waiting));
    expect(metric("Output")).toBe("100 tok/s");
    // Equal token counts over 1s and 9s: ratio of sums = 20, not mean rates ~55.6 or last ~11.1.
    const completed = publish(3, "idle", 200, 10000, 2);
    view.rerender(renderBoth(completed));
    expect(metric("Output")).toBe("20 tok/s");
    expect(document.querySelector(".pi-response-measurements")).toBeNull();
    const before = structuredClone(completed);
    view.rerender(renderBoth(completed, false));
    expect(metric("Output")).toBe("20 tok/s");
    view.rerender(renderBoth(completed));
    expect(completed).toEqual(before);
    expect(selectPiResponseMeasurementForSession(store.getState(), "weighted")).toBe(completed);
  });
  it("strictly validates transient output and explicitly marked partial coverage", () => {
    const output = {
      finalizedTokens: 20,
      activeTokens: 10,
      finalizedAttempts: 1,
      complete: true,
      subtype: "arguments" as const,
      decode: { basis: "nativeChunks" as const, tokens: 10, elapsedMs: 1000 },
    };
    expect(
      validResponseMeasurement(measurementFixture({ generation: 3, modelOutput: output })),
    ).toBe(true);
    expect(
      validResponseMeasurement(
        measurementFixture({
          generation: 3,
          modelOutput: {
            ...output,
            complete: false,
            decode: { ...output.decode, coverage: "partial" },
          },
        }),
      ),
    ).toBe(true);
    expect(
      validResponseMeasurement(
        measurementFixture({
          generation: 3,
          modelOutput: {
            ...output,
            rateBasis: "upstreamStream",
            decode: { ...output.decode, basis: "upstreamChunks" },
          },
        }),
      ),
    ).toBe(true);
    for (const modelOutput of [
      { ...output, rateBasis: "upstreamStream" }, // Native milliseconds cannot become upstream provenance.
      {
        ...output,
        rateBasis: "nativeDelivery",
        decode: { ...output.decode, basis: "upstreamChunks" },
      },
      { ...output, decode: { ...output.decode, basis: "upstreamChunks" } },
      { ...output, complete: true, decode: { ...output.decode, coverage: "partial" } },
      { ...output, complete: false, decode: { ...output.decode, coverage: "unknown" } },
      { ...output, rateBasis: "guessedGeneration" },
      { ...output, rateBasis: null },
      { ...output, activeTokens: NaN },
      { ...output, decode: { ...output.decode, basis: "old" } },
      { ...output, decode: { ...output.decode, tokens: 31 } },
      { ...output, decode: { ...output.decode, tokens: -1 } },
      { ...output, decode: { ...output.decode, tokens: 0.5 } },
      { ...output, decode: { ...output.decode, elapsedMs: 0 } },
      { ...output, decode: { ...output.decode, elapsedMs: Infinity } },
      { ...output, decode: { ...output.decode, elapsedMs: 0.5 } },
      { ...output, decode: { ...output.decode, extra: 1 } },
      { ...output, complete: false },
      { ...output, finalizedTokens: -1 },
      { ...output, finalizedAttempts: 3 },
      { ...output, finalizedAttempts: 0.5 },
      { ...output, finalizedAttempts: 0 }, // No finalized tokens before a finalized attempt.
      { ...output, finalizedTokens: Number.MAX_SAFE_INTEGER },
      { ...output, subtype: "unknown" },
      { ...output, complete: undefined },
      { ...output, extra: 1 },
      null,
    ])
      expect(
        validResponseMeasurement(
          measurementFixture({
            generation: 3,
            modelOutput,
          } as unknown as Partial<PiResponseMeasurement>),
        ),
      ).toBe(false);
    expect(validResponseMeasurement(measurementFixture({ modelOutput: output }))).toBe(false);
    expect(
      validResponseMeasurement(
        measurementFixture({ generation: 3, phase: "idle", modelOutput: output }),
      ),
    ).toBe(false);
  });

  it("rejects inconsistent raw and corrected scalars and preserves per-session identity", () => {
    const good = callStatisticsFixture();
    expect(validResponseMeasurement(measurementFixture({ callStatistics: good }))).toBe(true);
    for (const summary of [
      { ...good.summary, calls: 9 },
      { ...good.summary, firstMsSum: NaN },
      { ...good.summary, rateDurationMsSum: 0 },
      { ...good.summary, pending: 2 },
      { ...good.summary, rateMeasuredCount: 3 },
      { ...good.summary, answer: { ...good.summary.answer!, outputMsSum: 0 } },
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

describe("matched text-stream delivery projection", () => {
  it("accepts text time before First through Redux and retains completed facts without labels", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("text"));
    store.dispatch(sessionConnected("text"));
    const beforeFirst = measurementFixture({
      firstMs: null,
      lastMs: null,
      elapsedMs: 300,
      outputElapsedMs: 200,
      outputActive: true,
      samples: [{ atMs: 0, tokens: 0 }],
      completed: null,
    });
    expect(validResponseMeasurement(beforeFirst)).toBe(true);
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "text",
        measurement: beforeFirst,
        receivedAt: 1000,
      }),
    );
    expect(selectPiResponseMeasurementForSession(store.getState(), "text")?.measurement).toEqual(
      beforeFirst,
    );
    const done = measurementFixture({
      phase: "idle",
      completed: {
        attempt: 1,
        durationMs: 401,
        outputTokens: 999,
        text: { outputMs: 300, outputTokens: 6 },
        answer: { firstMs: 350, outputMs: 0, outputTokens: null },
      },
    });
    expect(validResponseMeasurement(done)).toBe(true);
    expect(texts(done)).toEqual([]);
    expect(done.completed?.text).toEqual({ outputMs: 300, outputTokens: 6 });
    const legacy = measurementFixture({
      phase: "idle",
      completed: {
        attempt: 1,
        durationMs: 5000,
        outputTokens: 999,
        answer: { firstMs: 350, outputMs: 300, outputTokens: 60 },
      },
    });
    expect(texts(legacy)).toEqual([]);
    const old = callStatisticsFixture();
    delete old.summary.text;
    render(<CockpitCallStatistics statistics={old} />);
    expect(metric("Output")).toBe("—");
    expect(metric("Avg first")).toBe("1.3s");
  });
  it.each([
    [0, "0"],
    [2, "0"],
    [505, "101"],
    [507, "101"],
    [508, "102"],
    [509, "102"],
    [5000, "1000"],
  ])("rounds Live for %i tokens over five seconds", (tokens, expected) => {
    const m = measurementFixture({
      outputElapsedMs: 5000,
      samples: [
        { atMs: 0, tokens: 0 },
        { atMs: 5000, tokens },
      ],
    });
    expect(texts(m)[0]).toBe(`Live ${expected} tok/s`);
  });
  it.each([
    [1, "1"],
    [203, "102"],
  ])("rounds Live positive half ties upward", (tokens, expected) => {
    const m = measurementFixture({
      outputElapsedMs: 2000,
      samples: [
        { atMs: 0, tokens: 0 },
        { atMs: 2000, tokens },
      ],
    });
    expect(texts(m)[0]).toBe(`Live ${expected} tok/s`);
  });
  it("separates eligible output time from First/wait and ages only the current output window", () => {
    const m = measurementFixture();
    expect(texts(m)).toEqual(["Live 36 tok/s", "First 2.0s"]);
    expect(texts(m, 6000)).toEqual(["Live 0 tok/s", "First 2.0s"]);
    for (const now of [900, 62000]) expect(texts(m, now)).toEqual(["First 2.0s"]);
    const thinking = measurementFixture({
      phase: "streaming",
      firstMs: null,
      lastMs: null,
      outputActive: false,
      outputElapsedMs: 0,
      samples: [],
    });
    expect(texts(thinking)).toEqual(["Wait 4.5s"]);
    expect(texts(thinking, 2000)).toEqual(["Wait 5.5s"]);
    expect(labels(thinking)[0].title).toContain("first text");
    const delayed = { ...m, elapsedMs: 14500, firstMs: 12000, lastMs: 14000 };
    expect(texts(delayed)).toEqual(["Live 36 tok/s", "First 12.0s"]);
    for (const lastMs of [null, 0, 1500])
      expect(labels({ ...m, lastMs }).some((s) => `${s.text} ${s.title}`.includes("Gap"))).toBe(
        false,
      );
  });
  it("never reuses provider-combined legacy rates or first output", () => {
    const legacy = measurementFixture();
    delete legacy.throughputBasis;
    delete legacy.outputElapsedMs;
    delete legacy.outputActive;
    legacy.completed = { attempt: 1, durationMs: 5000, outputTokens: 100 };
    expect(validResponseMeasurement(legacy)).toBe(true);
    expect(texts(legacy)).toEqual(["Wait 4.5s"]);
  });
  it("removes Last in every phase, preserving numeric Live including rounded zero and exclusions", () => {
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
    ).toContain("Retrying #2 · 1.0s · Rate limited");
    expect(texts(measurementFixture({ phase: "retrying" })).join(" ")).not.toContain(
      "Rate limited",
    );
    for (const tokens of [0, 1])
      expect(
        texts(
          measurementFixture({
            samples: [
              { atMs: 0, tokens: 0 },
              { atMs: 2000, tokens },
            ],
          }),
        ),
      ).toEqual(["Live 0 tok/s", "First 2.0s"]);
    expect(texts(measurementFixture({ completed: null }))).toEqual(["Live 36 tok/s", "First 2.0s"]);
    expect(texts(measurementFixture({ samples: [] }))).toEqual(["First 2.0s"]);
    expect(
      texts(
        measurementFixture({
          elapsedMs: 0,
          firstMs: 0,
          lastMs: 0,
          samples: [{ atMs: 0, tokens: 0 }],
        }),
      ),
    ).toEqual(["First 0.0s"]);
    for (const text of [
      null,
      { outputMs: 0, outputTokens: 10 },
      { outputMs: 1000, outputTokens: null },
    ])
      expect(
        texts(
          measurementFixture({
            phase: "idle",
            completed: { attempt: 1, durationMs: 5000, outputTokens: 900, text },
          }),
        ),
      ).toEqual([]);
    expect(
      texts(
        measurementFixture({
          phase: "tools",
          completed: {
            attempt: 1,
            durationMs: 5000,
            outputTokens: 900,
            text: { outputMs: 1000, outputTokens: 0 },
          },
        }),
      ),
    ).toEqual([]);
    expect(validResponseMeasurement(measurementFixture({ elapsedMs: NaN }))).toBe(false);
    expect(
      validResponseMeasurement(measurementFixture({ samples: [{ atMs: 0, tokens: -1 }] })),
    ).toBe(false);
    expect(validResponseMeasurement(measurementFixture({ outputElapsedMs: 5000 }))).toBe(false);
    expect(
      validResponseMeasurement(measurementFixture({ firstMs: null, outputActive: true })),
    ).toBe(true);
    expect(
      validResponseMeasurement(
        measurementFixture({ throughputBasis: undefined, firstMs: null, outputActive: true }),
      ),
    ).toBe(false);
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
    expect(screen.getByText("Live 36 tok/s")).toBeTruthy();
    expect(screen.queryByText(/^Last /)).toBeNull();
    for (const text of ["fixture/model", "Think: high", "Elapsed 5s"])
      expect(screen.getByText(text)).toBeTruthy();
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText("Live 0 tok/s")).toBeTruthy();
    expect(screen.queryByText(/^Gap /)).toBeNull();
    for (const phase of ["tools", "idle", "waiting", "streaming"] as const) {
      view.rerender(
        <PiHarnessStatusBar
          {...props}
          measurement={{
            measurement: measurementFixture({
              phase,
              ...(phase === "waiting" ? { firstMs: null, lastMs: null, samples: [] } : {}),
            }),
            receivedAt: Date.now(),
          }}
        />,
      );
      if (phase === "streaming") {
        expect(screen.getByText("Live 36 tok/s")).toBeTruthy();
        expect(screen.queryByText(/^Last /)).toBeNull();
      } else {
        expect(screen.queryByText(/^Live /)).toBeNull();
      }
      expect(screen.queryByText(/^Last /)).toBeNull();
      if (phase === "waiting") expect(screen.getByText("Wait 4.5s")).toBeTruthy();
    }
    act(() => vi.advanceTimersByTime(60250));
    expect(screen.queryByText(/^Live /)).toBeNull();
    expect(screen.queryByText(/^Last /)).toBeNull();
    expect(document.querySelector("[aria-live]")).toBeNull();
  });
});
