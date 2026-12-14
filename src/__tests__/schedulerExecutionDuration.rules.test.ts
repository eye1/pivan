import { expect, it } from "vitest";
import { schedulerExecutionDuration } from "../features/preferences/domain/schedulerExecutionDuration";

it.each([
  [0, "0s"],
  [85, "85ms"],
  [999, "999ms"],
  [1000, "1s"],
  [7120, "7s 120ms"],
  [59999, "59s 999ms"],
  [60000, "1m 0s"],
  [60120, "1m 0s"],
  [125120, "2m 5s"],
  [3600120, "60m 0s"],
  [90061120, "1501m 1s"],
  [7120.9, "7s 120ms"],
  [59999.9, "59s 999ms"],
])("formats %s elapsed milliseconds as %s without rounding or wrapping", (elapsed, display) => {
  expect(schedulerExecutionDuration(100, 100 + elapsed)).toBe(display);
});

it.each([
  [null, 100],
  [undefined, 100],
  [100, null],
  [100, undefined],
  [NaN, 100],
  [100, NaN],
  [Infinity, 100],
  [100, Infinity],
  [-Infinity, 100],
  [100, -Infinity],
  [100, 99],
  [100, 99.9],
  [-Number.MAX_VALUE, Number.MAX_VALUE],
])("marks unusable timing %s to %s unavailable rather than fabricating duration", (start, end) => {
  expect(schedulerExecutionDuration(start, end)).toBe("—");
});
