import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import {
  sampleTimingPresentation,
  timingPresentationKey,
} from "../features/cockpit/domain/timingPresentation";
import { timingBreakdown } from "../features/cockpit/domain/timingBreakdown";
import { projectSessionTiming, type PiSessionTiming } from "../shared/piSessionTiming";
import { measurementFixture } from "./factories/piResponseMeasurement";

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
      expect(value()).toBe("10s (100.0%)");
      expect(value("Cost")).toBe(`$${i.toFixed(2)}`);
    }
    advance(999);
    expect(value()).toBe("10s (100.0%)");
    advance(1);
    expect(value()).toBe("20s (100.0%)");
    advance(10000);
    expect(value()).toBe("30s (100.0%)");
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
    expect(value()).toBe("11s (100.0%)");
    advance(1000);
    view.rerender(draw(1, 3));
    expect(value()).toBe("11s (100.0%)");
    view.rerender(draw(2, 4));
    expect(value()).toBe("12s (100.0%)");
  });

  it("extends routine deferral throughout focus and for 10s after dismissal; semantic refresh keeps it open", () => {
    const phase = timing();
    const view = render(<CockpitCallStatistics timing={phase} />);
    const row = screen.getByText("Model stream").parentElement!;
    fireEvent.focus(row);
    advance(30000);
    expect(value()).toBe("10s (100.0%)");
    expect(screen.getByRole("tooltip")).toHaveTextContent("10s (100.0%)");
    view.rerender(
      <CockpitCallStatistics timing={phase} timingPresentation={{ boundary: "tool-done" }} />,
    );
    expect(value()).toBe("40s (100.0%)");
    expect(screen.getByRole("tooltip")).toHaveTextContent("40s (100.0%)");
    advance(20000);
    expect(value()).toBe("40s (100.0%)");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    advance(9999);
    expect(value()).toBe("40s (100.0%)");
    advance(1);
    expect(value()).toBe("1m 10s (100.0%)");
  });

  it("bridges pointer transfer into the portal and resumes a fresh cooldown on leave", () => {
    render(<CockpitCallStatistics timing={timing()} />);
    const slice = document.querySelector(".cockpit-timing-slice")!;
    fireEvent.mouseEnter(slice);
    fireEvent.mouseLeave(slice);
    advance(100);
    fireEvent.mouseEnter(screen.getByRole("tooltip"));
    advance(20000);
    expect(value()).toBe("10s (100.0%)");
    fireEvent.mouseLeave(screen.getByRole("tooltip"));
    advance(9999);
    expect(value()).toBe("10s (100.0%)");
    advance(1);
    expect(value()).toBe("40s (100.0%)");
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
    expect(value()).toBe("11s (100.0%)");
    advance(1000);
    view.rerender(
      <CockpitCallStatistics timing={{ ...phase, phase: "tool", boundaryAt: 102000 }} />,
    );
    expect(value()).toBe("10s (100.0%)");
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
    expect(value()).toBe("10s (100.0%)");
    expect(vi.getTimerCount()).toBe(0);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    expect(value()).toBe("40s (100.0%)");
    advance(9999);
    expect(value()).toBe("40s (100.0%)");
    advance(1);
    expect(value()).toBe("50s (100.0%)");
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
    expect(value()).toBe("10s (100.0%)");
    act(() =>
      intersect(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(value()).toBe("40s (100.0%)");
    advance(9999);
    expect(value()).toBe("40s (100.0%)");
    advance(1);
    expect(value()).toBe("50s (100.0%)");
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
