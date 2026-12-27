import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TaskDetailPullRequestCiSection } from "../features/kanban/ui/TaskDetailPullRequestCiSection";
import { makeCiMonitorRecord } from "./factories/ci";
import { buildKanbanBranchPrSnapshot } from "../features/kanban/model/kanbanBranchPr";
import type { KanbanChangeSize, KanbanCiTime, KanbanPullRequest } from "../shared/kanban";

vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);

const counts = { files: 1, linesAdded: 2, linesRemoved: 3, charsAdded: 40, charsRemoved: 90 };
const changeSize: KanbanChangeSize = {
  schemaVersion: 1,
  baseCommit: "a".repeat(40),
  mergeCommit: "b".repeat(40),
  measuredAt: "2026-12-25T10:00:00Z",
  fallback: { used: false, reason: null },
  rulesSource: "default",
  rulesVersion: "default-1",
  truncated: false,
  renameCount: 0,
  binaryFiles: 0,
  totals: { headline: counts, all: counts },
  categories: [
    { ...counts, id: "production", label: "Production code", headline: true, languages: [] },
  ],
};

it.each([
  [1, 1],
  [2, 2],
  [4, 1],
  [1, 0],
])("presents CI time for %i PRs with %i measured runs", (count, measuredRuns) => {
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
  const run = record.runs[0];
  if (measuredRuns === 2) {
    record.runs.push({
      ...run,
      attempt: 3,
      completedAt: "2026-12-25T10:02:00Z",
      runners: [{ runner: "ubuntu-latest", seconds: 120 }],
    });
  } else if (measuredRuns === 0) {
    record.runs = [{ ...run, completedAt: null, runners: [] }];
  }
  const pullRequests: KanbanPullRequest[] = [record, { ...record, runs: [] }, undefined, undefined]
    .slice(0, count)
    .map((ciTime, index) => ({
      number: index + 1,
      url: `https://github.com/example/app/pull/${index + 1}`,
      state: "MERGED",
      ci: "success",
      taskLink: null,
      ciTime,
      changeSize: index === 0 || index === 2 ? changeSize : undefined,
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
  const list = screen.getByRole("list", { name: "Repository PR and CI evidence" });
  const summary = within(list).getByText(/^CI time(?: ·|$)/);
  const sizeSummary = within(list).getAllByText(/^Change size ·/)[0];
  expect(summary.closest("details")?.open).toBe(count === 1);
  expect(sizeSummary.closest("details")?.open).toBe(count === 1);
  const report = screen.queryByRole("group", { name: "Combined PR report" });
  if (count > 1) {
    expect(report?.nextElementSibling).toBe(list);
    const combined = within(report!);
    const mergedSize = combined.getByText(
      count === 2 ? /^Change size · sum of 1 of 2 PRs/ : /^Change size · sum of 2 of 4 PRs/,
    );
    const mergedCi = combined.getByText(count === 2 ? "CI time · 2 PRs" : "CI time · 2 of 4 PRs");
    expect(mergedSize.closest("details")?.open).toBe(true);
    expect(mergedCi.closest("details")?.open).toBe(true);
    expect(combined.getByLabelText("CI time totals")).toBeVisible();
    expect(combined.queryByRole("list", { name: "CI run attempts" })).toBeNull();
    expect(within(list).queryByRole("list", { name: "CI run attempts" })).toBeNull();
    fireEvent.click(mergedSize);
    expect(mergedSize.closest("details")?.open).toBe(false);
    fireEvent.click(summary);
  } else {
    expect(report).toBeNull();
  }
  expect(summary).toHaveTextContent(/^CI time$/);
  const totals = within(list).getByLabelText("CI time totals");
  expect(Array.from(totals.querySelectorAll("dd"), (value) => value.textContent)).toEqual(
    measuredRuns === 2
      ? ["2.0", "2.1", "2"]
      : measuredRuns === 1
        ? ["1.0", "<0.1", "1"]
        : ["Unknown", "Unknown", "1"],
  );
  const rows = within(screen.getByRole("list", { name: "CI run attempts" })).getAllByRole(
    "listitem",
  );
  const attempt = within(rows[0]).getByRole("link", { name: "Test workflow" });
  expect(attempt).toHaveAttribute(
    "href",
    "https://github.com/example/fork/actions/runs/42/attempts/2",
  );
  expect(attempt).toHaveAttribute("rel", "noopener noreferrer");
  expect(rows[0]).toHaveTextContent("aaaaaaa · attempt 2 · failure");
  if (measuredRuns === 2) {
    expect(rows[0]).toHaveTextContent("<0.1 min (macos-latest) · result after 1.0 min");
    expect(rows[1]).toHaveTextContent("2.0 min (ubuntu-latest) · result after 2.0 min");
  } else {
    expect(rows[0]).toHaveTextContent(measuredRuns ? "macos-latest" : "runner unavailable");
    expect(rows[0]).not.toHaveTextContent(/\bmin\b/);
  }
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
