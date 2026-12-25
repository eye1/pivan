import { expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { SchedulerDialog } from "../features/preferences/ui/SchedulerDialog";
import type { JobObservation, RetentionFailure } from "../shared/schedulerObservations";
import { renderWithProviders } from "./test-utils";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const noItems = { failedCount: 0, items: [], systemTempErrors: 0 };
const cases: { name: string; detail: RetentionFailure; wording: string }[] = [
  {
    name: "locked scratch",
    detail: {
      ...noItems,
      failedCount: 1,
      items: [{ taskId: "T0091", resource: "scratch", cause: "permission" }],
    },
    wording: "Could not delete 1 item: T0091 scratch (a file is locked or not permitted).",
  },
  {
    name: "more failures than samples, including system temp",
    detail: {
      failedCount: 4,
      items: [
        { taskId: "T0092", resource: "origin-branch", cause: "server-refused" },
        { taskId: "T0093", resource: "worktree-registration", cause: "future-code" },
      ],
      systemTempErrors: 2,
    },
    wording:
      "Could not delete 4 items: T0092 remote branch (the server refused deletion), T0093 worktree registration (reason unavailable). System temp cleanup hit 2 errors.",
  },
  {
    name: "system temp only",
    detail: { ...noItems, systemTempErrors: 1 },
    wording: "System temp cleanup hit 1 error.",
  },
  {
    name: "whole sweep timeout",
    detail: { ...noItems, sweepError: "timeout" },
    wording: "Cleanup timed out before it could finish.",
  },
  {
    name: "whole sweep helper error",
    detail: { ...noItems, sweepError: "helper-error" },
    wording: "Cleanup could not finish because its helper failed.",
  },
];

function renderCleanup(latest: JobObservation["latest"]) {
  invoke.mockReset().mockResolvedValue([
    {
      jobId: "retention",
      workspaceRoot: null,
      instance: "workspace",
      generation: 1,
      active: true,
      schedule: "Hourly",
      current: null,
      latest,
    } satisfies JobObservation,
  ]);
  renderWithProviders(<SchedulerDialog onClose={vi.fn()} />);
  return screen.getByRole("article", { name: "Task and system temp folder cleanup" });
}

const times = { id: 2, startedAt: 50, finishedAt: 60 };
it.each(cases)("explains cleanup failure: $name", async ({ detail, wording }) => {
  const row = renderCleanup({ ...times, outcome: "failure", retentionFailure: detail });
  expect(await within(row).findByText(wording)).toBeVisible();
  expect(row).toHaveTextContent("Failure");
});

it.each(["success", "cancelled"] as const)("keeps %s cleanup unchanged", async (outcome) => {
  const row = renderCleanup({ ...times, outcome });
  expect(await within(row).findByText(outcome)).toBeVisible();
  expect(row.querySelectorAll("p")).toHaveLength(1);
});
