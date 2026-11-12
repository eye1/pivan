import { describe, expect, it } from "vitest";
import {
  projectTaskSources,
  projectTaskLocalFolders,
  taskScratchPath,
} from "../features/kanban/model/taskResources";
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
  it("projects distinct canonical local folders without repository metadata", () => {
    const task = makeTaskSummary({ kanban: null });
    const summary = makePivanWorkspaceWithTasks([task], { epicId: "E0001", epicSlug: "test" });
    expect(projectTaskLocalFolders(summary, task)).toEqual(
      [
        ["Scratch", "/ws/tmp/E0001/T0001"],
        ["Artifacts", "/ws/artifacts/E0001/T0001"],
        ["Legacy content", `${task.path}/content`],
      ].map(([role, path]) => ({
        id: role === "Legacy content" ? "content" : role.toLowerCase(),
        role,
        path,
        repository: null,
        branch: null,
        reason: null,
      })),
    );
    expect(projectTaskLocalFolders({ ...summary, root: "/ws/" }, task)).toEqual(
      projectTaskLocalFolders(summary, task),
    );
  });
  it("keeps all local rows visible but rejects absent, foreign and malformed identities", () => {
    const task = makeTaskSummary();
    const summary = makePivanWorkspaceWithTasks([task], { epicId: "E0001", epicSlug: "test" });
    const invalid = [
      { summary: null, task },
      { summary: { ...summary, epics: [] }, task },
      { summary: { ...summary, root: "/foreign" }, task },
      { summary, task: { ...task, id: "T0000" } },
      ...[
        "/ws/epics/E0001-test/T0001-test/../other",
        "/foreign/T0001-test",
        `${task.path}/`,
        `${task.path}/content`,
      ].map((path) => ({ summary, task: { ...task, path } })),
      ...["relative", "/ws/../ws", "/ws//nested"].map((root) => ({
        summary: { ...summary, root },
        task,
      })),
      ...["E0000", "E001", "E0001/../E0002"].map((id) => ({
        summary: { ...summary, epics: [{ ...summary.epics[0], id }] },
        task,
      })),
    ];
    for (const candidate of invalid) {
      const rows = projectTaskLocalFolders(candidate.summary, candidate.task);
      expect(rows).toHaveLength(3);
      expect(
        rows.every((row) => row.path === null && row.reason?.includes("identity unavailable")),
      ).toBe(true);
    }
    const traversal = { ...task, path: "/ws/epics/E0001-test/T0001-test/../other" };
    const forged = makePivanWorkspaceWithTasks([traversal], { epicId: "E0001", epicSlug: "test" });
    expect(projectTaskLocalFolders(forged, traversal).every((row) => row.path === null)).toBe(true);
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
  it("uses retained exact association while loading but never invents initial evidence", () => {
    const checkout = resourceCheckout();
    const pending = project([resourceRepo()], [checkout], [resourceGit(checkout)], "loading");
    expect(pending.find((row) => row.role === "Worktree")).toMatchObject({
      path: checkout.path,
      reason: null,
    });
    expect(
      projectTaskSources(
        [resourceRepo()],
        [checkout],
        { phase: "loading", error: null, statuses: null },
        null,
      ).find((row) => row.role === "Worktree")?.reason,
    ).toContain("inventory");
    expect(
      project(
        [resourceRepo()],
        [checkout],
        [resourceGit(checkout, { branch: "other" })],
        "loading",
      ).find((row) => row.role === "Worktree")?.path,
    ).toBeNull();
  });
  it.each(["unknown", "failed"])("never claims a worktree available from %s inventory", (phase) => {
    const checkout = resourceCheckout();
    const ready = project([resourceRepo()], [checkout], [resourceGit(checkout)]).find(
      (row) => row.role === "Worktree",
    )!;
    const retained = project([resourceRepo()], [checkout], [resourceGit(checkout)], phase).find(
      (row) => row.role === "Worktree",
    )!;
    expect(retained).toMatchObject({ id: ready.id, path: checkout.path, source: checkout });
    expect(retained.reason).toContain("inventory");
    expect(
      project([resourceRepo()], [checkout], [], phase).find((row) => row.role === "Worktree")?.path,
    ).toBeNull();
    expect(
      project(
        [resourceRepo()],
        [checkout],
        [resourceGit(checkout)],
        "ready",
        "Catalog failed",
      ).every((row) => row.reason === "Catalog failed"),
    ).toBe(true);
  });
});
