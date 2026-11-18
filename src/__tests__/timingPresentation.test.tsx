import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import {
  sampleTimingPresentation,
  timingPresentationKey,
} from "../features/cockpit/domain/timingPresentation";
import { timingBreakdown } from "../features/cockpit/domain/timingBreakdown";
import { projectSessionTiming, type PiSessionTiming } from "../shared/piSessionTiming";
import { callStatisticsFixture, measurementFixture } from "./factories/piResponseMeasurement";

const timing = (phase: PiSessionTiming["phase"] = "stream"): PiSessionTiming => ({
  totals: { wait: 0, stream: 10000, tool: 0, idle: 0 },
  phase,
  boundaryAt: 100000,
  modelPhase: "stream",
  pendingIdle: null,
});
const range = (endMs = 100000) => ({
  sessionId: "a",
  stopMessageId: null,
  complete: true,
  startMs: 90000,
  endMs,
  activityCount: 2,
});
const value = (label = "Model stream") => screen.getByText(label).nextElementSibling?.textContent;
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("matched non-thinking Output sample", () => {
  const model = (activeTokens = 0) =>
    measurementFixture({
      generation: 7,
      modelOutput: {
        rateBasis: "nativeDelivery",
        finalizedTokens: 30,
        activeTokens,
        finalizedAttempts: 1,
        complete: true,
        subtype: "arguments",
        decode: { basis: "nativeChunks", tokens: 30 + activeTokens, elapsedMs: 10000 },
      },
    });
  const matched = (): PiSessionTiming => ({
    ...timing(),
    outputGeneration: 7,
    streamSubtype: "arguments",
    totals: {
      idle: 0,
      tool: 0,
      wait: 3000,
      stream: 17000,
      split: { thinking: 7000, text: 4000, arguments: 6000 },
    },
  });

  it("does not promote legacy delivery pairs into generation evidence", () => {
    const measurement = model(90);
    delete measurement.modelOutput!.rateBasis;
    expect(sampleTimingPresentation({ measurement }, 100000).outputRate).toBeNull();
  });

  it("uses native matched sums independent of frontend timing, batching and idle age", () => {
    const input = { timing: matched(), measurement: model(90) };
    const sampled = sampleTimingPresentation(input, 100000);
    expect(sampled.outputRate).toBe(12); // (20+10 + 30+60) / (2+8), not mean(call rates).
    input.timing.totals.stream += 40000;
    input.timing.totals.split!.thinking += 40000;
    expect(sampleTimingPresentation(input, 100000).outputRate).toBe(12);
    input.timing.totals = {
      idle: 0,
      tool: 0,
      wait: 0,
      stream: 1,
      split: { thinking: 0, text: 1, arguments: 0 },
    };
    expect(sampleTimingPresentation(input, 100000).outputRate).toBe(12);
    input.timing.totals.stream = 0;
    input.timing.totals.split!.text = 0;
    expect(sampleTimingPresentation(input, 100000).outputRate).toBe(12);
    expect(sampleTimingPresentation({ measurement: model(90) }, 999999).outputRate).toBe(12);
  });

  it("fails closed on legacy, malformed and incomplete native pairs, not independent restored timing", () => {
    const input = { timing: matched(), measurement: model() };
    const cases = [
      { ...input, measurement: measurementFixture() },
      { ...input, measurement: { ...model(), generation: undefined } },
      {
        ...input,
        measurement: { ...model(), modelOutput: { ...model().modelOutput!, decode: null } },
      },
      {
        ...input,
        measurement: { ...model(), modelOutput: { ...model().modelOutput!, decode: undefined } },
      },
      {
        ...input,
        measurement: { ...model(), modelOutput: { ...model().modelOutput!, complete: false } },
      },
      {
        ...input,
        measurement: {
          ...model(),
          modelOutput: {
            ...model().modelOutput!,
            decode: { basis: "nativeChunks" as const, tokens: 10, elapsedMs: 0 },
          },
        },
      },
    ];
    for (const value of cases)
      expect(sampleTimingPresentation(value, 100000).outputRate).toBeNull();
    expect(
      sampleTimingPresentation(
        {
          ...input,
          measurement: {
            ...model(),
            modelOutput: {
              ...model().modelOutput!,
              finalizedTokens: 0,
              decode: { basis: "nativeChunks", tokens: 0, elapsedMs: 1 },
            },
          },
        },
        100000,
      ).outputRate,
    ).toBe(0);
  });

  it("shows the qualified upstream aggregate independently of donut and native delivery timing", () => {
    const base = model(90);
    const measurement = {
      ...base,
      modelOutput: {
        ...base.modelOutput!,
        rateBasis: "upstreamStream" as const,
        decode: { basis: "upstreamChunks" as const, tokens: 100, elapsedMs: 4000 },
      },
    };
    const sampled = sampleTimingPresentation({ measurement, timing: matched() }, 100000);
    expect(sampled.outputRate).toBe(25); // (60 text + 40 arguments) / (3s + 1s), not latest40 or mean30.
    expect(sampled.upstreamStream).toBe(true);
    expect(sampled.generationUnavailable).toBe(false);
    render(<CockpitCallStatistics timing={matched()} timingPresentation={{ measurement }} />);
    expect(value("Output")).toBe("25 tok/s");
    expect(value("Model stream")).toBe("10s");
    expect(screen.getByText("Output").parentElement?.title).toContain(
      "Approximate average upstream",
    );
    expect(screen.queryByText(/Last/)).toBeNull();
    expect(
      sampleTimingPresentation(
        {
          measurement: {
            ...measurement,
            modelOutput: { ...measurement.modelOutput, decode: base.modelOutput!.decode },
          },
        },
        100000,
      ).outputRate,
    ).toBeNull();
  });

  it.each([0, 120, 99999])(
    "keeps Claude Code delivery %i unavailable without erasing timing or adjacent metrics",
    (tokens) => {
      const base = model();
      const measurement = {
        ...base,
        callStatistics: callStatisticsFixture(),
        modelOutput: {
          ...base.modelOutput!,
          rateBasis: "generationUnavailable" as const,
          finalizedTokens: tokens,
          decode: { basis: "nativeChunks" as const, tokens, elapsedMs: 1 },
        },
      };
      const sampled = sampleTimingPresentation({ measurement, timing: matched() }, 100000);
      expect(sampled.outputRate).toBeNull();
      expect(sampled.generationUnavailable).toBe(true);
      expect(sampled.key).not.toBe(timingPresentationKey({ measurement: base, timing: matched() }));
      render(
        <CockpitCallStatistics
          cost={0}
          usage={{ input: 10, cacheRead: 0, cacheWrite: 0 }}
          statistics={measurement.callStatistics}
          timing={matched()}
          timingPresentation={{ measurement }}
        />,
      );
      expect(value("Output")).toBe("—");
      expect(screen.getByText("Output").parentElement?.title).toContain(
        "streaming speed unavailable",
      );
      expect(value("Model stream")).toBe("10s");
      expect(value("Cost")).toBe("$0.00");
      expect(value("Cache hit")).toBe("0.0%");
    },
  );

  it("keeps buffered decode unavailable without erasing independently observed stream coverage", () => {
    const measurement = {
      ...model(),
      callStatistics: callStatisticsFixture(),
      modelOutput: {
        ...model().modelOutput!,
        finalizedTokens: 99999,
        decode: null,
      },
    };
    render(<CockpitCallStatistics timing={matched()} timingPresentation={{ measurement }} />);
    expect(value("Output")).toBe("—");
    expect(value("Model stream")).toBe("10s");
    expect(screen.queryByText(/Last/)).toBeNull();
  });

  it("samples explicitly partial fresh-epoch pairs without accepting unmarked incomplete data", () => {
    const base = model();
    const measurement = {
      ...base,
      modelOutput: {
        ...base.modelOutput!,
        complete: false,
        decode: {
          basis: "nativeChunks" as const,
          tokens: 2,
          elapsedMs: 1000,
          coverage: "partial" as const,
        },
      },
    };
    expect(sampleTimingPresentation({ measurement }, 100000).outputRate).toBe(2);
    expect(timingPresentationKey({ measurement })).not.toBe(
      timingPresentationKey({ measurement: base }),
    );
    render(<CockpitCallStatistics timingPresentation={{ measurement }} />);
    expect(screen.getByText("Output").nextElementSibling?.textContent).toBe("2 tok/s");
    expect(screen.getByText("Output").parentElement?.getAttribute("title")).toContain(
      "some excluded",
    );
  });

  it("allows complete same-native pairs with restored statistics and genuinely close receipts without a cap", () => {
    const measurement = {
      ...model(),
      callStatistics: callStatisticsFixture(),
      modelOutput: {
        ...model().modelOutput!,
        finalizedTokens: 150,
        decode: { basis: "nativeChunks" as const, tokens: 120, elapsedMs: 1 },
      },
    };
    expect(sampleTimingPresentation({ measurement }, 100000).outputRate).toBe(120000);
    expect(sampleTimingPresentation({ measurement }, 999999).outputRate).toBe(120000);
  });

  it.each([
    [0, "0"],
    [4, "0"],
    [5, "1"],
    [1014, "101"],
    [1015, "102"],
    [1016, "102"],
    [10000, "1000"],
  ])("rounds the rendered Output for %i tokens without changing its sample", (tokens, expected) => {
    const measurement = {
      ...model(),
      modelOutput: {
        ...model().modelOutput!,
        finalizedTokens: tokens,
        decode: { basis: "nativeChunks" as const, tokens, elapsedMs: 10000 },
      },
    };
    const input = { timing: matched(), measurement };
    expect(sampleTimingPresentation(input, 100000).outputRate).toBe(tokens / 10);
    render(<CockpitCallStatistics timing={input.timing} timingPresentation={{ measurement }} />);
    expect(value("Output")).toBe(`${expected} tok/s`);
  });

  it("freezes tokens and denominator together under parent renders, disclosure, finalization and hidden catchup", () => {
    const phase = matched();
    const draw = (tokens: number, finalized = false) => (
      <CockpitCallStatistics
        timing={phase}
        timingPresentation={{
          measurement: finalized
            ? {
                ...model(),
                phase: "idle",
                modelOutput: {
                  ...model().modelOutput!,
                  subtype: null,
                  finalizedTokens: tokens,
                  finalizedAttempts: 2,
                  decode: { basis: "nativeChunks", tokens, elapsedMs: 30000 },
                },
              }
            : model(tokens),
        }}
      />
    );
    const view = render(draw(90));
    expect(value("Output")).toBe("12 tok/s");
    advance(1000);
    view.rerender(draw(210));
    expect(value("Output")).toBe("12 tok/s");
    advance(9000);
    expect(value("Model stream")).toBe("20s");
    expect(value("Output")).toBe("24 tok/s"); // 240 / native 10s, latest pair at shared refresh.
    fireEvent.focus(screen.getByText("Model stream").parentElement!);
    advance(10000);
    view.rerender(draw(300));
    expect(value("Output")).toBe("24 tok/s");
    view.rerender(draw(300, true));
    expect(value("Output")).toBe("10 tok/s"); // Final replaces active, never adds both.
    expect(screen.getByRole("tooltip")).toHaveTextContent("30s");
    expect(screen.queryByText(/Last/)).toBeNull();
  });
});

describe("timing-only sampled presentation", () => {
  it("holds a leading 10s cooldown under continual parent/token renders and samples latest inputs", () => {
    const phase = timing();
    const view = render(
      <CockpitCallStatistics
        timing={phase}
        cost={1}
        timingPresentation={{ measurement: measurementFixture() }}
      />,
    );
    for (let i = 1; i <= 9; i++) {
      advance(1000);
      view.rerender(
        <CockpitCallStatistics
          timing={{ ...phase }}
          cost={i}
          timingPresentation={{ measurement: measurementFixture({ sequence: i }) }}
        />,
      );
      expect(value()).toBe("10s");
      expect(value("Cost")).toBe(`$${i.toFixed(2)}`);
    }
    advance(999);
    expect(value()).toBe("10s");
    advance(1);
    expect(value()).toBe("20s");
    advance(10000);
    expect(value()).toBe("30s");
    expect(phase.totals.stream).toBe(10000); // Sampling never writes facts.
  });

  it("refreshes each completed LLM call inside a still-running phase, not duplicate sequence receipts", () => {
    const phase = timing();
    const draw = (attempt: number | null, sequence: number) => (
      <CockpitCallStatistics
        timing={phase}
        timingPresentation={{
          measurement: measurementFixture({
            sequence,
            completed: attempt === null ? null : { attempt, durationMs: 1000, outputTokens: 10 },
          }),
        }}
      />
    );
    const view = render(draw(null, 1));
    advance(1000);
    view.rerender(draw(1, 2));
    expect(value()).toBe("11s");
    advance(1000);
    view.rerender(draw(1, 3));
    expect(value()).toBe("11s");
    view.rerender(draw(2, 4));
    expect(value()).toBe("12s");
  });

  it("extends routine deferral throughout focus and for 10s after dismissal; semantic refresh keeps it open", () => {
    const phase = timing();
    const view = render(<CockpitCallStatistics timing={phase} />);
    const row = screen.getByText("Model stream").parentElement!;
    fireEvent.focus(row);
    advance(30000);
    expect(value()).toBe("10s");
    expect(screen.getByRole("tooltip")).toHaveTextContent("10s (100.0%)");
    view.rerender(
      <CockpitCallStatistics timing={phase} timingPresentation={{ boundary: "tool-done" }} />,
    );
    expect(value()).toBe("40s");
    expect(screen.getByRole("tooltip")).toHaveTextContent("40s (100.0%)");
    advance(20000);
    expect(value()).toBe("40s");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    advance(9999);
    expect(value()).toBe("40s");
    advance(1);
    expect(value()).toBe("1m 10s");
  });

  it("bridges pointer transfer into the portal and resumes a fresh cooldown on leave", () => {
    render(<CockpitCallStatistics timing={timing()} />);
    const slice = document.querySelector(".cockpit-timing-slice")!;
    fireEvent.mouseEnter(slice);
    fireEvent.mouseLeave(slice);
    advance(100);
    fireEvent.mouseEnter(screen.getByRole("tooltip"));
    advance(20000);
    expect(value()).toBe("10s");
    fireEvent.mouseLeave(screen.getByRole("tooltip"));
    advance(9999);
    expect(value()).toBe("10s");
    advance(1);
    expect(value()).toBe("40s");
  });

  it("refreshes phase/tool/terminal boundaries and invalidates identical-number identity changes", () => {
    const phase = timing();
    const view = render(
      <CockpitCallStatistics timing={phase} timingPresentation={{ identity: "a" }} />,
    );
    fireEvent.focus(screen.getByText("Model stream").parentElement!);
    advance(1000);
    view.rerender(<CockpitCallStatistics timing={phase} timingPresentation={{ identity: "b" }} />);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(value()).toBe("11s");
    advance(1000);
    view.rerender(
      <CockpitCallStatistics timing={{ ...phase, phase: "tool", boundaryAt: 102000 }} />,
    );
    expect(value()).toBe("10s");
    advance(1000);
    view.rerender(
      <CockpitCallStatistics
        timing={{ ...phase, phase: null, totals: { ...phase.totals, tool: 3000 } }}
      />,
    );
    expect(value("Tool execute")).toContain("3s");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("suspends when hidden, catches up once, then cleans timers/listeners on unmount", () => {
    const phase = timing();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const view = render(<CockpitCallStatistics timing={phase} />);
    hidden.mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    advance(30000);
    expect(value()).toBe("10s");
    expect(vi.getTimerCount()).toBe(0);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    expect(value()).toBe("40s");
    advance(9999);
    expect(value()).toBe("40s");
    advance(1);
    expect(value()).toBe("50s");
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    fireEvent(document, new Event("visibilitychange"));
  });

  it("suspends offscreen and catches up once without replaying routine ticks", () => {
    let intersect: IntersectionObserverCallback;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          intersect = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const view = render(<CockpitCallStatistics timing={timing()} />);
    advance(30000);
    expect(value()).toBe("10s");
    act(() =>
      intersect(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(value()).toBe("40s");
    advance(9999);
    expect(value()).toBe("40s");
    advance(1);
    expect(value()).toBe("50s");
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores nonsemantic token/sequence changes but keys retries, completion, and generation", () => {
    const input = { timing: timing(), measurement: measurementFixture({ completed: null }) };
    const key = timingPresentationKey(input);
    expect(
      timingPresentationKey({
        ...input,
        measurement: { ...input.measurement, sequence: 99, elapsedMs: 12345 },
      }),
    ).toBe(key);
    for (const measurement of [
      { ...input.measurement, phase: "retrying" as const },
      { ...input.measurement, generation: 2 },
      { ...input.measurement, completed: { attempt: 1, durationMs: 1000, outputTokens: 2 } },
    ])
      expect(timingPresentationKey({ ...input, measurement })).not.toBe(key);
  });
});

describe("common-cutoff discrepancy", () => {
  it.each(["stream", "tool"] as const)(
    "reproduces sparse %s false drift without modifying Total or phase measurements",
    (phase) => {
      const t = { ...timing(phase), totals: { wait: 10000, stream: 0, tool: 0, idle: 0 } };
      const input = { timing: t, elapsed: { ms: 10000, label: "10s" }, activityRange: range() };
      expect(timingBreakdown(projectSessionTiming(t, 180000), 10000).mismatch).not.toBeNull();
      const sample = sampleTimingPresentation(input, 180000);
      expect(sample.totals?.[phase]).toBe(80000);
      expect(sample.elapsed).toEqual(input.elapsed);
      expect(sample.comparison).toEqual({ available: true, mismatch: null });
      expect(t.totals[phase]).toBe(0);
    },
  );

  it("retains genuine comparable overruns during active work and after settlement", () => {
    for (const phase of ["stream", "tool", null] as const) {
      const t = { ...timing(phase), totals: { wait: 70000, stream: 0, tool: 0, idle: 0 } };
      expect(
        sampleTimingPresentation(
          { timing: t, activityRange: range(), elapsed: { ms: 10000, label: "10s" } },
          180000,
        ).comparison.mismatch,
      ).toContain("1m 00s (600.0%)");
    }
  });

  it("does not invent past decomposition when activity cutoff precedes the current phase", () => {
    const t = timing();
    const input = { timing: t, activityRange: range(99000), elapsed: { ms: 9000, label: "9s" } };
    expect(sampleTimingPresentation(input, 180000).comparison).toEqual({
      available: false,
      mismatch: null,
    });
    const sample = sampleTimingPresentation(
      { ...input, activityRange: range(100000), elapsed: { ms: 10000, label: "10s" } },
      180000,
    );
    expect(sample.comparison.available).toBe(true);
    render(
      <CockpitCallStatistics
        timing={t}
        elapsed={input.elapsed}
        timingPresentation={{ activityRange: input.activityRange }}
      />,
    );
    const chart = document.querySelector(".cockpit-timing-chart")!;
    expect(document.getElementById(chart.getAttribute("aria-describedby")!)?.textContent).toContain(
      "comparison unavailable",
    );
  });

  it("keeps invalid ranges incomparable and excludes open Idle and backwards clock projection", () => {
    const t = timing("idle");
    const sample = sampleTimingPresentation(
      { timing: t, activityRange: { ...range(), complete: false } },
      90000,
    );
    expect(sample.totals).toEqual(t.totals);
    expect(sample.comparison.available).toBe(false);
    expect(
      sampleTimingPresentation({ timing: timing(), elapsed: { ms: 10000, label: "10s" } }, 200000)
        .comparison.available,
    ).toBe(false);
  });
});
