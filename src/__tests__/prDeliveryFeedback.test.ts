import { describe, expect, it } from "vitest";
import {
  closedTaskPullRequestBadge,
  collectPullRequestStateRequests,
} from "../features/kanban/model/prDeliveryFeedback";
import type { KanbanPullRequest, KanbanRepository } from "../shared/kanban";
import {
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";

const now = Date.parse("2026-12-09T15:00:00Z");
const pr: KanbanPullRequest = {
  number: 42,
  url: "https://github.com/eye1/pivan/pull/42",
  state: "open",
  ci: "failed",
  taskLink: null,
};
const repository: KanbanRepository = {
  name: "pivan",
  baseBranch: null,
  featureBranch: null,
  deployTarget: null,
  pullRequests: [pr],
};

function doneTask(repositories = [repository]) {
  return makeTaskSummary({
    statusText: "✅ Done",
    terminalAt: "2026-12-09T14:00:00Z",
    kanban: makeKanbanMetadata({ repositories }),
  });
}

const firstKey = JSON.stringify(["pivan", "42"]);

function checked(state: string) {
  return { status: "checked", state, checkedAt: "2026-12-09T15:01:00Z" } as const;
}

describe("recorded PR delivery projection", () => {
  it("deduplicates number and URL records, but not different repositories", () => {
    const task = doneTask([
      {
        ...repository,
        pullRequests: [
          { ...pr, url: null },
          { ...pr, number: null },
        ],
      },
      { ...repository, name: "other" },
    ]);
    const ws = makePivanWorkspaceWithTasks([task, task], {
      workspaceOverrides: { repos: [{ name: "pivan", path: "/repos/pivan", isGitRepo: true }] },
    });
    const before = JSON.stringify(ws);
    expect(collectPullRequestStateRequests(ws, now)).toEqual([
      { key: firstKey, prRef: pr.url, repoPath: "/repos/pivan" },
      { key: JSON.stringify(["other", "42"]), prRef: pr.url, repoPath: null },
    ]);
    expect(closedTaskPullRequestBadge(task, {}, now)).toEqual({
      confirmedOpen: false,
      hint: "other #42: open not confirmed; pivan #42: open not confirmed",
    });
    expect(JSON.stringify(ws)).toBe(before);
  });

  it("keeps explicit open with missing identity visible, without asking GitHub", () => {
    const task = doneTask([{ ...repository, pullRequests: [{ ...pr, number: null, url: null }] }]);
    expect(closedTaskPullRequestBadge(task, {}, now)?.hint).toContain(
      "pivan PR 1: open not confirmed",
    );
    expect(collectPullRequestStateRequests(makePivanWorkspaceWithTasks([task]), now)).toEqual([]);
  });

  it.each([null, "unknown", "draft", "closed", "merged"])(
    "never infers open from URL, failed CI or %s",
    (state) => {
      const task = doneTask([{ ...repository, pullRequests: [{ ...pr, state }] }]);
      expect(closedTaskPullRequestBadge(task, {}, now)).toBeNull();
      expect(collectPullRequestStateRequests(makePivanWorkspaceWithTasks([task]), now)).toEqual([]);
    },
  );

  it.each([
    ["✅ Done", "2026-12-06T15:00:00Z", true],
    ["❌ Cancelled", "2026-12-06T15:00:01Z", true],
    ["✅ Done", "2026-12-06T14:59:59Z", false],
    ["❌ Cancelled", null, false],
    ["🟡 In progress", "2026-12-09T14:00:00Z", false],
  ] as const)("shares the 72-hour candidate window: %s %s", (statusText, terminalAt, eligible) => {
    const task = { ...doneTask(), statusText, terminalAt };
    expect(collectPullRequestStateRequests(makePivanWorkspaceWithTasks([task]), now)).toHaveLength(
      eligible ? 1 : 0,
    );
    expect(Boolean(closedTaskPullRequestBadge(task, { [firstKey]: checked("OPEN") }, now))).toBe(
      eligible,
    );
  });

  it.each(["MERGED", "CLOSED"])("hides the badge for GitHub state %s", (state) => {
    expect(closedTaskPullRequestBadge(doneTask(), { [firstKey]: checked(state) }, now)).toBeNull();
  });

  it.each([
    [undefined, "open not confirmed"],
    [{ status: "pending" }, "checking GitHub"],
    [{ status: "failed", error: "Offline" }, "open not confirmed"],
    [checked("FUTURE"), "open not confirmed"],
  ] as const)("keeps unresolved checks distinct from a confirmed Open: %j", (check, hint) => {
    expect(closedTaskPullRequestBadge(doneTask(), { [firstKey]: check }, now)).toEqual({
      confirmedOpen: false,
      hint: `pivan #42: ${hint}`,
    });
  });

  it("confirms open if any recorded PR is open on GitHub and explains the other results", () => {
    const task = doneTask([
      {
        ...repository,
        pullRequests: [pr, { ...pr, number: 43, url: null }, { ...pr, number: 44, url: null }],
      },
    ]);
    expect(
      closedTaskPullRequestBadge(
        task,
        {
          [firstKey]: checked("MERGED"),
          [JSON.stringify(["pivan", "43"])]: checked("OPEN"),
          [JSON.stringify(["pivan", "44"])]: { status: "failed", error: "Offline" },
        },
        now,
      ),
    ).toEqual({
      confirmedOpen: true,
      hint: "pivan #42: merged on GitHub; pivan #43: open on GitHub; pivan #44: open not confirmed",
    });
  });
});
