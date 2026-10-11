import { describe, expect, it } from "vitest";
import { projectTaskSources, taskScratchPath } from "../features/kanban/model/taskResources";
import type { KanbanRepository } from "../shared/kanban";
import type { GitRepoStatus } from "../shared/git";
import type { SourceCheckout } from "../services/sourceBrowser";
import { makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";

import { resourceRepo, resourceCheckout, resourceGit } from "./factories/taskResources";
const project = (
  repos: KanbanRepository[],
  catalog: SourceCheckout[],
  statuses: GitRepoStatus[],
  phase = "ready",
  catalogReason: string | null = null,
) => projectTaskSources(repos, catalog, { phase, statuses, error: null }, catalogReason);

describe("conservative task resources", () => {
  it("derives canonical scratch from exact displayed-task membership, independent of slugs/CWD", () => {
    const task = makeTaskSummary();
    const summary = makePivanWorkspaceWithTasks([task], { epicId: "E0001", epicSlug: "test" });
    expect(taskScratchPath(summary, task)).toBe("/ws/tmp/E0001/T0001");
    expect(taskScratchPath(null, task)).toBeNull();
    expect(taskScratchPath(summary, { ...task, id: "T0000" })).toBeNull();
    expect(taskScratchPath(summary, { ...task, path: `${task.path}/../foreign` })).toBeNull();
    expect(taskScratchPath({ ...summary, root: "/other" }, task)).toBeNull();
    expect(taskScratchPath(summary, { ...task, path: "/foreign/T0001-test" })).toBeNull();
  });
  it("supports multiple exact repositories and all clean/dirty matching roots, deduplicated and stable", () => {
    const a = resourceCheckout();
    const b = resourceCheckout("app", "worktree", "second");
    const c = resourceCheckout("other");
    const primary = resourceCheckout("app", "primary");
    const catalog = [c, b, a, a, primary];
    const statuses = [
      resourceGit(a),
      resourceGit(a),
      resourceGit(b, { files: [{ path: `${b.path}/x`, repoRelativePath: "x", status: "M" }] }),
      resourceGit(c),
    ];
    const rows = project([resourceRepo("other"), resourceRepo()], catalog, statuses);
    expect(rows.filter((row) => row.path && !row.reason).map((row) => row.path)).toEqual([
      primary.path,
      b.path,
      a.path,
      c.path,
    ]);
    expect(rows.filter((row) => row.role === "Worktree")).toHaveLength(3);
    expect(
      project(
        [resourceRepo(), resourceRepo("other")],
        [...catalog].reverse(),
        [...statuses].reverse(),
      ),
    ).toEqual(rows);
  });
  it("does not strip owners, substitute same-branch foreign repos, or guess an unadmitted root", () => {
    const checkout = resourceCheckout();
    expect(
      project([resourceRepo("owner/app")], [checkout], [resourceGit(checkout)]).every(
        (row) => row.path === null,
      ),
    ).toBe(true);
    expect(
      project([resourceRepo()], [checkout], [resourceGit(checkout, { repoName: "foreign" })]).find(
        (row) => row.role === "Worktree",
      )?.path,
    ).toBeNull();
    expect(
      project([resourceRepo()], [], [resourceGit(checkout)]).every((row) => row.path === null),
    ).toBe(true);
  });
  it("keeps primary available with missing worktree/branch, but no unrelated checkout fallback", () => {
    const primary = resourceCheckout("app", "primary");
    const worktree = resourceCheckout();
    const rows = project([resourceRepo("app", null)], [primary, worktree], [resourceGit(worktree)]);
    expect(rows[0]).toMatchObject({ path: primary.path, reason: null });
    expect(rows[1]).toMatchObject({ path: null, reason: "No task feature branch recorded." });
    expect(project([resourceRepo()], [primary], [])[1].reason).toContain("No admitted worktree");
    expect(project([], [worktree], [resourceGit(worktree)])[0].reason).toContain(
      "No task repository metadata",
    );
  });
  it("rejects conflicting branch/catalog/Git evidence rather than choosing first", () => {
    const checkout = resourceCheckout();
    const status = resourceGit(checkout);
    expect(
      project([resourceRepo(), resourceRepo("app", "other")], [checkout], [status]).every((row) =>
        Boolean(row.reason),
      ),
    ).toBe(true);
    for (const [catalog, statuses] of [
      [[checkout, { ...checkout, repository: "foreign" }], [status]],
      [[checkout, { ...checkout, name: "conflicting" }], [status]],
      [[checkout], [status, { ...status, branch: "other" }]],
    ] as const) {
      expect(
        project([resourceRepo()], [...catalog], [...statuses]).find(
          (row) => row.role === "Worktree",
        )?.reason,
      ).toContain("Conflicting checkout evidence");
    }
  });
  it.each(["unknown", "loading", "failed"])(
    "never claims a worktree available from %s inventory",
    (phase) => {
      const checkout = resourceCheckout();
      expect(
        project([resourceRepo()], [checkout], [resourceGit(checkout)], phase).find(
          (row) => row.role === "Worktree",
        )?.reason,
      ).toContain("inventory");
      expect(
        project(
          [resourceRepo()],
          [checkout],
          [resourceGit(checkout)],
          "ready",
          "Catalog failed",
        ).every((row) => row.reason === "Catalog failed"),
      ).toBe(true);
    },
  );
});
