import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { TaskDetailPullRequestCiSection } from "../features/kanban/ui/TaskDetailPullRequestCiSection";
import { makeCiMonitorRecord } from "./factories/ci";

it("links pending checks with a web URL and shows the other checks as plain text", () => {
  const runUrl = "https://github.com/example/app/actions/runs/42/job/21";
  const pending = { status: "IN_PROGRESS", conclusion: null };
  render(
    <TaskDetailPullRequestCiSection
      taskId="T0001"
      repositoryRecords={[]}
      hasRecordedPullRequests={false}
      checkedResults={[]}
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
