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
    // T1793: distinct literal branches are independent allocations, not conflicts.
    // The recorded allocation without an exact checkout stays unavailable.
    expect(
      project([resourceRepo(), resourceRepo("app", "other")], [checkout], [status])
        .filter((row) => row.role === "Worktree")
        .map((row) => [row.branch, row.path, Boolean(row.reason)]),
    ).toEqual([
      ["other", null, true],
      ["task/feature", checkout.path, false],
    ]);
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

describe("same-repository allocations (T1793)", () => {
  const a = resourceCheckout("app", "worktree", "alloc-a");
  const b = resourceCheckout("app", "worktree", "alloc-b");
  const primary = resourceCheckout("app", "primary");
  const repos = [
    resourceRepo("app", "task/allocation-a"),
    resourceRepo("app", "task/allocation-b"),
  ];
  const statuses = [
    resourceGit(a, { branch: "task/allocation-a" }),
    resourceGit(b, { branch: "task/allocation-b" }),
  ];
  const worktrees = (rows: ReturnType<typeof project>) =>
    rows.filter((row) => row.role === "Worktree");

  it("resolves each corroborated allocation independently with one primary clone", () => {
    const rows = project(repos, [primary, a, b], statuses);
    expect(rows.filter((row) => row.role === "Primary clone")).toEqual([
      expect.objectContaining({ path: primary.path, reason: null, branch: null }),
    ]);
    expect(worktrees(rows).map((row) => [row.branch, row.path, row.reason])).toEqual([
      ["task/allocation-a", a.path, null],
      ["task/allocation-b", b.path, null],
    ]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    // Reorder of metadata, catalog and inventory keeps the same identities.
    expect(project([...repos].reverse(), [b, primary, a], [...statuses].reverse())).toEqual(rows);
  });

  it("never pairs a missing allocation with its surviving sibling or the primary", () => {
    const rows = project(repos, [primary, a], [statuses[0]]);
    expect(worktrees(rows)).toEqual([
      expect.objectContaining({ branch: "task/allocation-a", path: a.path, reason: null }),
      expect.objectContaining({
        branch: "task/allocation-b",
        path: null,
        reason: expect.stringContaining("No admitted worktree"),
      }),
    ]);
  });

  it("lists every exact candidate root for one allocation without borrowing the sibling's", () => {
    const duplicate = resourceCheckout("app", "worktree", "alloc-a-copy");
    const rows = project(
      [...repos, repos[0]],
      [primary, a, b, duplicate],
      [...statuses, resourceGit(duplicate, { branch: "task/allocation-a" })],
    );
    // Identical metadata rows do not create a second allocation; each exact root is
    // shown with its own path rather than choosing a first match.
    expect(worktrees(rows).map((row) => [row.branch, row.path])).toEqual([
      ["task/allocation-a", a.path],
      ["task/allocation-a", duplicate.path],
      ["task/allocation-b", b.path],
    ]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    const contradictory = project(
      repos,
      [primary, a, b],
      [...statuses, resourceGit(a, { branch: "task/allocation-b" })],
    );
    expect(worktrees(contradictory).map((row) => [row.path, row.reason])).toEqual([
      [a.path, "Conflicting checkout evidence; association uncertain."],
      [a.path, "Conflicting checkout evidence; association uncertain."],
      [b.path, null],
    ]);
  });

  it("retains case-distinct literal branches and an empty branch as separate honest rows", () => {
    const rows = project(
      [
        resourceRepo("app", "task/allocation-a"),
        resourceRepo("app", "Task/Allocation-A"),
        resourceRepo("app", null),
      ],
      [primary, a],
      [statuses[0]],
    );
    expect(worktrees(rows).map((row) => [row.branch, row.path, row.reason])).toEqual([
      [null, null, "No task feature branch recorded."],
      ["Task/Allocation-A", null, expect.stringContaining("No admitted worktree")],
      ["task/allocation-a", a.path, null],
    ]);
    expect(rows.filter((row) => row.role === "Primary clone")).toHaveLength(1);
  });
});
