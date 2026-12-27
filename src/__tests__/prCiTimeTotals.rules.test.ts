import { expect, it } from "vitest";
import { summarizeCiTime } from "../features/kanban/model/prCiTime";
import type { KanbanCiTimeRun } from "../shared/kanban";

const run: KanbanCiTimeRun = {
  runId: 42,
  attempt: 1,
  workflow: "CI",
  headSha: "a".repeat(40),
  conclusion: "failure",
  requestedAt: "2026-12-25T10:00:00Z",
  completedAt: "2026-12-25T10:02:06Z",
  runners: [{ runner: "macos", seconds: 2 }],
};

it("sums actual runner seconds before formatting and takes the slowest completed result", () => {
  expect(
    summarizeCiTime([
      run,
      {
        ...run,
        attempt: 2,
        conclusion: "success",
        completedAt: "2026-12-25T10:01:00Z",
        runners: [
          { runner: "macos", seconds: 2 },
          { runner: "linux", seconds: 2 },
        ],
      },
      {
        ...run,
        runId: 43,
        conclusion: "cancelled",
        completedAt: "2026-12-25T10:30:00Z",
        runners: [],
      },
    ]),
  ).toEqual({ count: 3, resultMinutes: "2.1", usedMinutes: "0.1" });
});

it("does not turn absent runner or result times into zero", () => {
  expect(summarizeCiTime([{ ...run, completedAt: null, runners: [] }])).toEqual({
    count: 1,
    resultMinutes: null,
    usedMinutes: null,
  });
  expect(
    summarizeCiTime([{ ...run, runners: [{ runner: "linux", seconds: 0 }] }]).usedMinutes,
  ).toBe("0.0");
});
