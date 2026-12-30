import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { TaskDetailPullRequestCiSection } from "../features/kanban/ui/TaskDetailPullRequestCiSection";
import { renderWithProviders } from "./test-utils";
import { makeCiMonitorRecord } from "./factories/ci";
import { buildKanbanBranchPrSnapshot } from "../features/kanban/model/kanbanBranchPr";
import type { KanbanChangeSize, KanbanCiTime, KanbanPullRequest } from "../shared/kanban";

vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);

beforeEach(() => localStorage.clear());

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
  { count: 1, left: "Change size · 1 file", characters: "+40 / −90 chars", lines: "+2 / −3 lines" },
  {
    count: 2,
    left: "Change size · 2 files · sum of 2 PRs",
    characters: "+80 / −180 chars",
    lines: "+4 / −6 lines",
  },
])(
  "shows only the current total, open or collapsed, for $count PRs",
  ({ count, left, characters, lines }) => {
    const snapshot = buildKanbanBranchPrSnapshot(
      {
        repositories: [
          {
            name: "app",
            baseBranch: "main",
            featureBranch: "task",
            deployTarget: null,
            pullRequests: Array.from({ length: count }, (_, index) => ({
              number: index + 1,
              url: `https://github.com/example/app/pull/${index + 1}`,
              state: "MERGED",
              ci: "success",
              taskLink: null,
              changeSize,
            })),
          },
        ],
      },
      null,
    );
    const first = renderWithProviders(
      <TaskDetailPullRequestCiSection
        taskId="T0001"
        sessions={null}
        repositoryRecords={snapshot.repositoryRecords}
      />,
    );
    const summary = screen.getByText(/^Change size ·/).closest("summary")!;
    const details = summary.closest("details")!;
    const widget = within(details);
    const heading = (total: string) => expect(summary.textContent).toBe(`${left} ${total}`);
    expect(details.open).toBe(true);
    heading(characters);
    fireEvent.click(summary);
    expect(details.open).toBe(false);
    heading(characters);
    fireEvent.click(summary);
    fireEvent.click(widget.getByRole("button", { name: "Lines" }));
    heading(lines);
    fireEvent.click(summary);
    expect(details.open).toBe(false);
    heading(lines);
    fireEvent.click(summary);
    expect(widget.getByRole("button", { name: "Lines", pressed: true })).toBeVisible();
    heading(lines);
    first.unmount();
    renderWithProviders(
      <TaskDetailPullRequestCiSection
        taskId="T0002"
        sessions={null}
        repositoryRecords={snapshot.repositoryRecords}
      />,
    );
    expect(screen.getByRole("button", { name: "Lines", pressed: true })).toBeVisible();
    const newSummary = screen.getByText(/^Change size ·/).closest("summary")!;
    fireEvent.click(newSummary);
    expect(newSummary).toHaveTextContent(lines);
  },
);

it.each([
  [1, 1, "another-app"],
  [2, 2, "another-app"],
  [2, 2, "app"],
  [4, 1, "another-app"],
  [1, 0, "another-app"],
])("%i PRs, %i measured runs, second repository %s", (count, measuredRuns, secondRepo) => {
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
          name: secondRepo,
          baseBranch: "main",
          featureBranch: "task-follow-up",
          deployTarget: null,
          pullRequests: pullRequests.slice(1),
        },
      ],
    },
    null,
  );
  renderWithProviders(
    <TaskDetailPullRequestCiSection
      taskId="T0001"
      sessions={<h4>Sessions</h4>}
      repositoryRecords={snapshot.repositoryRecords}
    />,
  );
  const list = screen.getByRole("list", { name: "Repository PR and CI evidence" });
  const report = screen.getByRole("group", { name: "Task results" });
  expect(report.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const results = within(report);
  const ci = report.querySelector<HTMLElement>(
    count > 1 ? ".kanban-task-ci-time" : ".kanban-task-results-sessions > details > summary",
  )!;
  expect(ci).toHaveTextContent(/^CI time ·/);
  expect(Array.from(ci.querySelectorAll("strong"), (element) => element.textContent)).toEqual(
    measuredRuns === 0
      ? ["1"]
      : measuredRuns === 2
        ? ["2.0 min", "2.1 min", "2"]
        : ["1.0 min", "<0.1 min", "1"],
  );
  const size = report.querySelector<HTMLElement>(".kanban-task-results > details > summary")!;
  expect(size.closest("details")?.open).toBe(true);
  expect(size.closest("details")).toHaveClass("kanban-frame");
  expect(Array.from(size.querySelectorAll("strong"), (element) => element.textContent)).toEqual(
    count === 4 ? ["2", "+80 / −180"] : ["1", "+40 / −90"],
  );
  expect(results.queryByRole("list", { name: "CI run attempts" })).toBeNull();
  if (count > 1) {
    expect(size).toHaveTextContent(count === 2 ? "sum of 1 of 2 PRs" : "sum of 2 of 4 PRs");
    expect(ci).toHaveTextContent(
      count === 2
        ? "CI time · 2 PRs · 2.0 min slowest result · 2.1 min used · 2 runs"
        : "CI time · 2 of 4 PRs · 1.0 min to result · <0.1 min used · 1 run",
    );
    expect(ci.closest("details")).toBeNull();
    expect(ci).toHaveClass("kanban-frame");
    const perPr = within(list).getByText(
      measuredRuns === 2 ? "2.1 min · 2 runs" : "<0.1 min · 1 run",
    );
    expect(perPr.closest("details")?.open).toBe(false);
    expect(within(list).queryByLabelText("CI time totals")).toBeNull();
    expect(within(list).queryByText(/^Change size ·/)).toBeNull();
    expect(list).toHaveClass("kanban-frame");
    const rows = within(list).getAllByRole("listitem");
    if (secondRepo === "app") {
      expect(rows[0]).toHaveTextContent(/^#1 · Merged · CI success/);
      expect(rows[1]).toHaveTextContent(/^#2 · Merged · CI success/);
    } else {
      expect(rows[0]).toHaveTextContent(/^app #1 · Merged · CI success/);
      expect(rows[1]).toHaveTextContent(/^another-app #2 · Merged · CI success/);
    }
    expect(within(list).getByRole("link", { name: "Pull request #1" })).toHaveAttribute(
      "title",
      "https://github.com/example/app/pull/1",
    );
    fireEvent.click(perPr);
    expect(perPr.closest("details")?.open).toBe(true);
    const totals = within(list).getByLabelText("CI time totals");
    expect(Array.from(totals.querySelectorAll("dd"), (value) => value.textContent)).toEqual(
      measuredRuns === 2 ? ["2.0", "2.1", "2"] : ["1.0", "<0.1", "1"],
    );
  } else {
    expect(ci).toHaveTextContent(
      measuredRuns
        ? "1.0 min to result · <0.1 min used · 1 run"
        : "result time unavailable · used time unavailable · 1 run",
    );
    expect(ci.closest("details")?.open).toBe(false);
    expect(ci.closest("details")).toHaveClass("kanban-frame");
    expect(list.querySelector("details")).toBeNull();
    expect(list.querySelector("li")).toHaveTextContent(/^#1 · Merged · CI success/);
    fireEvent.click(ci);
    expect(ci.closest("details")?.open).toBe(true);
    expect(results.queryByLabelText("CI time totals")).toBeNull();
  }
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
  if (count === 1) {
    fireEvent.click(ci);
    expect(ci.closest("details")?.open).toBe(false);
  }
});

it("links pending checks with a web URL and shows the other checks as plain text", () => {
  const runUrl = "https://github.com/example/app/actions/runs/42/job/21";
  const pending = { status: "IN_PROGRESS", conclusion: null };
  renderWithProviders(
    <TaskDetailPullRequestCiSection
      taskId="T0001"
      sessions={<h4>Sessions</h4>}
      repositoryRecords={[]}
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

it("emphasises exact PR CI statuses, not historical notes", () => {
  const snapshot = buildKanbanBranchPrSnapshot(
    {
      repositories: [
        {
          name: "app",
          baseBranch: "main",
          featureBranch: "task",
          deployTarget: null,
          pullRequests: [
            {
              number: 1,
              url: "https://github.com/example/app/pull/1",
              state: "OPEN",
              ci: "failure",
              taskLink: null,
            },
            {
              number: 2,
              url: "https://github.com/example/app/pull/2",
              state: "OPEN",
              ci: "pending",
              taskLink: null,
            },
            {
              number: 3,
              url: "https://github.com/example/app/pull/3",
              state: "MERGED",
              ci: "passed; prior failures retained",
              taskLink: null,
            },
          ],
        },
      ],
    },
    null,
  );
  renderWithProviders(
    <TaskDetailPullRequestCiSection
      taskId="T0001"
      sessions={<h4>Sessions</h4>}
      repositoryRecords={snapshot.repositoryRecords}
    />,
  );
  const list = screen.getByRole("list", { name: "Repository PR and CI evidence" });
  expect(list.querySelector("li")).toHaveTextContent("#1 · Open · CI failure");
  expect(within(list).getByText("CI failure")).toHaveClass("kanban-pr-ci--danger");
  expect(within(list).getByText("CI pending")).toHaveClass("kanban-pr-ci--warning");
  const historicalNote = within(list).getByText("CI passed; prior failures retained");
  expect(historicalNote).not.toHaveClass("kanban-pr-ci--danger");
  expect(historicalNote).not.toHaveClass("kanban-pr-ci--warning");
  expect(within(list).getByRole("link", { name: "Pull request #2" })).toHaveAttribute(
    "href",
    "https://github.com/example/app/pull/2",
  );
});
