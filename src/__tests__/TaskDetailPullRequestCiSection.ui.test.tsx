import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { TaskDetailPullRequestCiSection } from "../features/kanban/ui/TaskDetailPullRequestCiSection";
import { makeCiMonitorRecord } from "./factories/ci";
import { buildKanbanBranchPrSnapshot } from "../features/kanban/model/kanbanBranchPr";
import type { KanbanCiTime, KanbanPullRequest } from "../shared/kanban";

it.each([1, 2, 3])("discloses a timed PR with the default for %i recorded PRs", (count) => {
  const recordedAt = "2026-12-25T10:00:00Z";
  const record: KanbanCiTime = {
    mergeCommit: "c".repeat(40),
    measuredAt: recordedAt,
    headRepository: "example/fork",
    runs: [
      {
        runId: 42,
        attempt: 2,
        workflow: "Test workflow",
        headSha: "a".repeat(40),
        conclusion: "failure",
        requestedAt: recordedAt,
        completedAt: "2026-12-25T10:01:00Z",
        runners: [{ runner: "macos-latest", seconds: 4 }],
      },
    ],
  };
  const pullRequests: KanbanPullRequest[] = [record, { ...record, runs: [] }, undefined]
    .slice(0, count)
    .map((ciTime, index) => ({
      number: index + 1,
      url: `https://github.com/example/app/pull/${index + 1}`,
      state: "MERGED",
      ci: "success",
      taskLink: null,
      ciTime,
    }));
  const snapshot = buildKanbanBranchPrSnapshot(
    {
      repositories: [
        {
          name: "app",
          baseBranch: "main",
          featureBranch: "task",
          deployTarget: null,
          pullRequests: pullRequests.slice(0, 1),
        },
        {
          name: "another-app",
          baseBranch: "main",
          featureBranch: "task",
          deployTarget: null,
          pullRequests: pullRequests.slice(1),
        },
      ],
    },
    null,
  );
  render(
    <TaskDetailPullRequestCiSection
      taskId="T0001"
      repositoryRecords={snapshot.repositoryRecords}
      hasRecordedPullRequests
    />,
  );
  const summary = screen.getByText(/^CI time ·/);
  const disclosure = summary.closest("details");
  expect(disclosure?.open).toBe(count < 3);
  if (count === 3) fireEvent.click(summary);
  expect(disclosure).toHaveAttribute("open");
  const rows = screen.getByRole("list", { name: "CI run attempts" });
  const attempt = within(rows).getByRole("link", { name: "Test workflow" });
  expect(attempt).toHaveAttribute(
    "href",
    "https://github.com/example/fork/actions/runs/42/attempts/2",
  );
  expect(attempt).toHaveAttribute("rel", "noopener noreferrer");
  expect(within(rows).getByRole("listitem")).toHaveTextContent("<0.1 min (macos-latest)");
});

it("links pending checks with a web URL and shows the other checks as plain text", () => {
  const runUrl = "https://github.com/example/app/actions/runs/42/job/21";
  const pending = { status: "IN_PROGRESS", conclusion: null };
  render(
    <TaskDetailPullRequestCiSection
      taskId="T0001"
      repositoryRecords={[]}
      hasRecordedPullRequests={false}
      ciMonitorRecord={makeCiMonitorRecord({
        summary: "3 pending checks",
        pendingChecks: [
          { ...pending, name: "Validate", detailsUrl: runUrl },
          { ...pending, name: "Queued build", detailsUrl: null },
          { ...pending, name: "Check with non-web URL", detailsUrl: "file:///tmp/check" },
        ],
      })}
    />,
  );

  const monitor = screen.getByRole("group", { name: "CI monitor" });
  expect(monitor).toHaveTextContent("3 pending checks");
  const checks = within(monitor).getByRole("list", { name: "Pending CI checks" });
  const run = within(checks).getByRole("link", { name: "Validate" });
  expect(run).toHaveAttribute("href", runUrl);
  expect(run).toHaveAttribute("target", "_blank");
  expect(run).toHaveAttribute("rel", "noopener noreferrer");
  expect(within(checks).getByText("Queued build")).toBeVisible();
  expect(within(checks).getByText("Check with non-web URL")).toBeVisible();
  expect(within(checks).getAllByRole("link")).toEqual([run]);
});
