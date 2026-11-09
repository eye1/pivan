import { describe, expect, it } from "vitest";
import { formatTaskDetailsExecutionTime } from "../features/kanban/model/kanbanVelocity";

describe("task details execution time", () => {
  it.each([
    [0, "0 min"],
    [29_999, "0 min"],
    [30_000, "1 min"],
    [59 * 60_000, "59 min"],
    [59 * 60_000 + 30_000, "1 h"],
    [90 * 60_000, "1 h 30 min"],
    [991 * 60_000, "16 h 31 min"],
    [1439 * 60_000 + 30_000, "1 d"],
    [2160 * 60_000, "1 d 12 h"],
    [1441 * 60_000, "1 d 1 min"],
    [4321 * 60_000, "3 d 1 min"],
    [14400000 * 60_000, "10000 d"],
  ])("formats %s ms as %s", (duration, expected) => {
    expect(formatTaskDetailsExecutionTime(duration)).toBe(expected);
  });

  it.each([null, -1, NaN, Infinity, -Infinity])("rejects invalid duration %s", (duration) => {
    expect(formatTaskDetailsExecutionTime(duration)).toBeNull();
  });
});
