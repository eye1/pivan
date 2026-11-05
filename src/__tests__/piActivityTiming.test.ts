import { describe, expect, it } from "vitest";
import {
  projectSessionTiming,
  transitionSessionTiming,
  validTimingTotals,
} from "../shared/piSessionTiming";
import { activityTiming } from "../features/cockpit/domain/activityTiming";

describe("exclusive activity timing", () => {
  it("cuts ordered stream subtypes without double credit or restarting repeats", () => {
    let timing = transitionSessionTiming(undefined, "wait", 0)!;
    timing = transitionSessionTiming(timing, "stream", 2000, undefined, "thinking")!;
    timing = transitionSessionTiming(timing, "stream", 3000, undefined, "thinking")!;
    expect(timing.boundaryAt).toBe(2000);
    timing = transitionSessionTiming(timing, "stream", 6000, undefined, "text")!;
    timing = transitionSessionTiming(timing, "stream", 9000, undefined, "arguments")!;
    timing = transitionSessionTiming(timing, "tool", 11000)!;
    const totals = projectSessionTiming(timing, 15000)!;
    expect(totals).toEqual({
      idle: 0,
      wait: 2000,
      stream: 9000,
      tool: 4000,
      split: { thinking: 4000, text: 3000, arguments: 2000 },
    });
    expect(activityTiming(totals, 20000).totals).toEqual({
      wait: 6000,
      stream: 3000,
      tool: 6000,
      idle: 0,
    });
    expect(activityTiming(totals, 20000).unknown).toBe(5000);
  });
  it("leaves legacy stream Unknown and rejects inconsistent split", () => {
    const legacy = { wait: 20000, stream: 40000, tool: 10000, idle: 15000 };
    expect(activityTiming(legacy, 100000)).toMatchObject({ unknown: 55000, partial: true });
    expect(
      activityTiming(
        { ...legacy, split: { thinking: 10000, text: 15000, arguments: 5000 } },
        100000,
      ),
    ).toMatchObject({ unknown: 25000, partial: true });
    expect(
      validTimingTotals({ ...legacy, split: { thinking: 50000, text: 0, arguments: 0 } }),
    ).toBe(false);
  });
  it("cuts ambiguous metadata and backwards clocks without guessing", () => {
    let timing = transitionSessionTiming(undefined, "stream", 100, undefined, "thinking")!;
    timing = transitionSessionTiming(timing, "stream", 1000, undefined, null)!;
    expect(projectSessionTiming(timing, 2000)?.split?.thinking).toBe(900);
    timing = transitionSessionTiming(timing, "stream", 500, undefined, "text")!;
    expect(projectSessionTiming(timing, 2000)?.split?.text).toBe(0);
  });
});
