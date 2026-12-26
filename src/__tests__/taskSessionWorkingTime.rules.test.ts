import { describe, expect, it } from "vitest";
import { projectTaskSessions } from "../features/kanban/model/taskDetailPresentation";

function workingTime(workingMs: number | null) {
  return projectTaskSessions({
    rows: [
      {
        kind: "planning",
        model: null,
        knownCostUsd: 0,
        incomplete: false,
        turns: 1,
        workingMs,
        timeIncomplete: workingMs === null,
      },
    ],
    reviewed: "no",
    extraFixes: false,
  }).totalWorkingTime;
}

describe("session working time", () => {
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
    expect(workingTime(duration)).toBe(expected);
  });

  it("keeps missing duration unknown", () => {
    expect(workingTime(null)).toBe("Unknown");
  });
});
