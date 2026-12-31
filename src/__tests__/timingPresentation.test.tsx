import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { CockpitCallStatistics as CallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import { CockpitTimingBreakdown } from "../features/cockpit/ui/CockpitTimingBreakdown";
import { createTimingPresentationClock } from "../features/session-interaction/state/timingPresentationClock";
import {
  sampleTimingPresentation,
  timingPresentationKey,
  type TimingPresentationInput,
} from "../features/session-interaction/domain/timingPresentation";
import type { PiSessionTiming } from "../shared/piSessionTiming";
import { callStatisticsFixture, measurementFixture } from "./factories/piResponseMeasurement";

const timing = (phase: PiSessionTiming["phase"] = "model"): PiSessionTiming => ({
  totals: { model: 10000, tool: 0, idle: 0 },
  phase,
  boundaryAt: 100000,
  modelPhase: "model",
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
const value = (label = "Model work") => screen.getByText(label).nextElementSibling?.textContent;
const stats = (completed: number) => {
  const fixture = callStatisticsFixture();
  return {
    ...fixture,
    summary: { ...fixture.summary, completed, calls: fixture.summary.calls - 2 + completed },
  };
};
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function CockpitCallStatistics({
  timing,
  timingPresentation,
  cost,
}: {
  timing: PiSessionTiming;
  timingPresentation?: Omit<TimingPresentationInput, "timing">;
  cost?: number;
}) {
  const [clock] = useState(() => createTimingPresentationClock({ timing, ...timingPresentation }));
  const [node, setNode] = useState<HTMLElement | null>(null);
  useLayoutEffect(
    () => clock.update({ timing, ...timingPresentation }),
    [clock, timing, timingPresentation],
  );
  const subscribe = useCallback(
    (notify: () => void) => (node ? clock.observe(node, notify) : () => {}),
    [clock, node],
  );
  const sample = useSyncExternalStore(subscribe, clock.getSnapshot);
  const hold = useCallback(
    (held: boolean) => {
      if (node) clock.setHeld(node, held);
    },
    [clock, node],
  );
  return (
    <CallStatistics
      cost={cost}
      timingView={
        <CockpitTimingBreakdown
          elementRef={setNode}
          totals={sample?.totals ?? null}
          comparison={sample?.comparison}
          elapsed={sample?.elapsed}
          identity={sample?.input.identity}
          onInteractionChange={hold}
          legendPercentages={false}
        />
      }
    />
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.setSystemTime(100000);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("timing-only sampled presentation", () => {
  it("holds a leading 10s cooldown under continual parent/progress renders and samples latest inputs", () => {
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
    expect(phase.totals.model).toBe(10000);
  });

  it("refreshes each completed LLM call inside a still-running phase, not duplicate sequence receipts", () => {
    const phase = timing();
    const draw = (completed: number, sequence: number) => (
      <CockpitCallStatistics
        timing={phase}
        timingPresentation={{
          measurement: measurementFixture({
            sequence,
            callStatistics: stats(completed),
          }),
        }}
      />
    );
    const view = render(draw(0, 1));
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
    const row = screen.getByText("Model work").parentElement!;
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
    fireEvent.focus(screen.getByText("Model work").parentElement!);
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

  it("ignores nonsemantic sequence changes but keys retries, completion, and generation", () => {
    const input = {
      timing: timing(),
      measurement: measurementFixture({ callStatistics: stats(0) }),
    };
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
      { ...input.measurement, callStatistics: stats(1) },
    ])
      expect(timingPresentationKey({ ...input, measurement })).not.toBe(key);
  });
});

describe("Total and the discrepancy cutoff", () => {
  it.each([
    ["model", "Model work", "Tool execute"],
    ["tool", "Tool execute", "Model work"],
  ] as const)("advances Total and the silent %s segment together", (phase, growing, fixed) => {
    const t = { ...timing(phase), totals: { model: 10000, tool: 10000, idle: 0, [phase]: 0 } };
    render(
      <CockpitCallStatistics
        timing={t}
        timingPresentation={{ activityRange: { ...range(99000), startMs: 85000 } }}
      />,
    );
    expect(value("Total")).toBe("15s");
    advance(10000);
    expect(value("Total")).toBe("25s");
    expect(value(growing)).toBe("10s");
    expect(value(fixed)).toBe("10s");
    expect(value("Unknown")).toBe("5s");
    expect(t.totals[phase]).toBe(0);
  });

  it("returns to the recorded span on settlement and leaves Total and parts frozen", () => {
    const elapsed = { ms: 10000, label: "10s" };
    const activityRange = range();
    const running = sampleTimingPresentation({ timing: timing(), activityRange }, 130000);
    expect(running.elapsed?.ms).toBe(40000);
    const settled = { ...timing(null), totals: { model: 7000, tool: 3000, idle: 0 } };
    for (const now of [130000, 180000]) {
      const sample = sampleTimingPresentation({ timing: settled, activityRange }, now);
      expect(sample.elapsed).toEqual(elapsed);
      expect(sample.totals).toEqual(settled.totals);
      expect(sample.comparison).toEqual({ available: true, mismatch: null });
    }
  });

  it("times the first silent wait even with only one activity and no recorded Elapsed", () => {
    const sample = sampleTimingPresentation(
      { timing: timing(), activityRange: { ...range(), activityCount: 1, startMs: 100000 } },
      120000,
    );
    expect(sample.elapsed).toEqual({ ms: 20000, label: "20s" });
  });

  it.each([
    ["model", "66.7"],
    ["tool", "66.7"],
    [null, "600.0"],
  ] as const)("retains genuine comparable overruns in phase %s", (phase, pct) => {
    const t = { ...timing(phase), totals: { model: 70000, tool: 0, idle: 0 } };
    const sample = sampleTimingPresentation({ timing: t, activityRange: range() }, 180000);
    expect(sample.comparison.mismatch).toContain(`1m 00s (${pct}%)`);
  });

  it("keeps a cut-off range frozen without inventing past phase decomposition", () => {
    const t = timing();
    const input = {
      timing: t,
      activityRange: { ...range(99000), stopMessageId: "cutoff" },
    };
    expect(sampleTimingPresentation(input, 180000).elapsed).toEqual({ ms: 9000, label: "9s" });
    expect(sampleTimingPresentation(input, 180000).comparison).toEqual({
      available: false,
      mismatch: null,
    });
    const sample = sampleTimingPresentation(
      {
        ...input,
        activityRange: { ...range(), stopMessageId: "cutoff" },
      },
      180000,
    );
    expect(sample.comparison.available).toBe(true);
    render(
      <CockpitCallStatistics
        timing={t}
        timingPresentation={{ activityRange: input.activityRange }}
      />,
    );
    const chart = document.querySelector(".cockpit-timing-chart")!;
    expect(document.getElementById(chart.getAttribute("aria-describedby")!)?.textContent).toContain(
      "comparison unavailable",
    );
  });

  it("does not count an open operator wait or extend Total backwards", () => {
    const elapsed = { ms: 10000, label: "10s" };
    const activityRange = range();
    for (const [phase, now] of [
      ["idle", 180000],
      ["model", 99000],
    ] as const) {
      const t = timing(phase);
      const sample = sampleTimingPresentation({ timing: t, activityRange }, now);
      expect(sample.elapsed).toEqual(elapsed);
      expect(sample.totals).toEqual(t.totals);
    }
  });

  it("keeps invalid and missing ranges incomparable", () => {
    const t = timing("model");
    const sample = sampleTimingPresentation(
      { timing: t, activityRange: { ...range(), complete: false } },
      90000,
    );
    expect(sample.totals).toEqual(t.totals);
    expect(sample.comparison.available).toBe(false);
    expect(sampleTimingPresentation({ timing: timing() }, 200000).comparison.available).toBe(false);
  });
});
