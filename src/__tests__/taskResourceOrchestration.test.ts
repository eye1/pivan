import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeTaskResources,
  observeTaskResources,
  refreshTaskResources,
  taskResourceAvailability,
  userOpenTaskResourceInGit,
  userRevealTaskResource,
} from "../features/kanban/state/taskResourceThunks";
import {
  projectTaskLocalFolders,
  projectTaskSources,
  type TaskResource,
} from "../features/kanban/model/taskResources";
import { allReposGitStatusRefreshed } from "../features/git/state/gitSlice";
import { loadSourceDirectory } from "../features/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { sidebarHiddenSet, sidebarViewChanged } from "../store/slices/uiPrefsSlice";
import * as git from "../services/git";
import * as source from "../services/sourceBrowser";
import * as workspace from "../services/workspace";
import type { FileTreeEntry } from "../types";
import { createTestStore } from "./factories/store";
import { makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { resourceCheckout, resourceGit, resourceRepo } from "./factories/taskResources";

vi.mock("../services/git");
vi.mock("../services/sourceBrowser");
vi.mock("../services/workspace");

const owner = "kanban";
const root = "/ws";
const checkout = resourceCheckout();
const repos = [resourceRepo()];
const task = makeTaskSummary();
const next = makeTaskSummary({ id: "T0002", path: "/ws/epics/E0001-test/T0002-next" });
const summary = makePivanWorkspaceWithTasks([task, next], { epicId: "E0001", epicSlug: "test" });
const status = resourceGit(checkout, {
  files: [{ path: `${checkout.path}/file`, repoRelativePath: "file", status: "M" }],
});
const worktree = projectTaskSources(
  repos,
  [checkout],
  { phase: "ready", statuses: [status], error: null },
  null,
)[1];
const [scratch, artifacts, legacy] = projectTaskLocalFolders(summary, task);
const entry = (path: string, isDirectory = true): FileTreeEntry => ({
  path,
  name: path.split("/").at(-1)!,
  isDirectory,
  isFile: !isDirectory,
});
const parent = (row: TaskResource) => row.path!.slice(0, row.path!.lastIndexOf("/"));
const localEntries = async (path: string) => {
  const child = [scratch, artifacts, legacy].find((row) => parent(row) === path);
  return child ? [entry(child.path!)] : [];
};
const readLocal = vi.mocked(workspace.readWorkspaceDirectory);
const readSource = vi.mocked(source.readSourceDirectory);
const localMissing = vi.mocked(workspace.workspaceDirectoryMissing);
const sourceMissing = vi.mocked(source.sourceDirectoryMissing);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function setup() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(summary));
  store.dispatch(sidebarHiddenSet(true));
  const section = (key = owner) => store.getState().taskResources[key];
  const observe = (
    rows: TaskResource[],
    options: {
      owner?: string;
      taskPath?: string;
      revealIdentity?: string;
      root?: string | null;
    } = {},
  ) =>
    store.dispatch(
      observeTaskResources({
        owner,
        root,
        taskPath: task.path,
        revealIdentity: "current",
        rows,
        ...options,
      }),
    );
  const availability = (row: TaskResource, key = owner) =>
    taskResourceAvailability(section(key), row);
  return {
    store,
    section,
    observe,
    availability,
    refresh: (key = owner) => store.dispatch(refreshTaskResources(key)),
    close: (key = owner) => store.dispatch(closeTaskResources(key)),
    reveal: (row: TaskResource, key = owner) =>
      store.dispatch(userRevealTaskResource({ owner: key, root, task, row })),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(source.readSourceCatalog).mockResolvedValue([checkout]);
  vi.mocked(git.listAllGitChanges).mockResolvedValue([status]);
  readSource.mockResolvedValue([]);
  readLocal.mockImplementation(localEntries);
  sourceMissing.mockResolvedValue(false);
  localMissing.mockResolvedValue(false);
});

const checking = "Checking directory availability…";
const available = { hidden: false, reason: null };

describe("directory observations", () => {
  it("refuses refresh and reveal without a current workspace section", async () => {
    const view = setup();
    await view.observe([worktree], { root: null });
    await view.refresh();
    await view.reveal(worktree);
    expect(readSource).not.toHaveBeenCalled();
    expect(source.readSourceCatalog).not.toHaveBeenCalled();
  });

  it.each([worktree, scratch, artifacts, legacy])(
    "hides only confirmed missing $role and refreshes hidden targets",
    async (row) => {
      const view = setup();
      const missing = row.source ? sourceMissing : localMissing;
      const fail = async (path: string) => {
        if (path === row.path) throw new Error("Directory missing");
        return localEntries(path);
      };
      if (row.source) readSource.mockImplementation((_, path) => fail(path));
      else readLocal.mockImplementation(fail);
      missing.mockResolvedValueOnce(true);
      await view.observe([row]);
      expect(view.availability(row)).toMatchObject({ hidden: true });
      expect(missing).toHaveBeenCalledWith(...(row.source ? [row.source.path] : [root, row.path]));

      const pending = deferred<boolean>();
      missing.mockReturnValueOnce(pending.promise);
      const refresh = view.refresh();
      expect(view.availability(row)).toMatchObject({ hidden: true });
      pending.resolve(false);
      await refresh;
      expect(view.availability(row)).toEqual({
        hidden: false,
        reason: "This folder cannot be browsed right now. Directory missing",
      });

      readSource.mockResolvedValue([]);
      readLocal.mockImplementation(localEntries);
      await view.refresh();
      expect(view.availability(row)).toEqual(available);
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
      expect(workspace.createWorkspaceDirectory).not.toHaveBeenCalled();
    },
  );

  it.each([
    [artifacts, "absent"],
    [legacy, "absent"],
    [artifacts, "file"],
    [legacy, "file"],
    [artifacts, "Permission denied"],
    [legacy, "Path is outside workspace root"],
  ])("checks parent membership before $0.role listing (%s)", async (row, failure) => {
    const view = setup();
    const pending = deferred<FileTreeEntry[]>();
    readLocal.mockReturnValueOnce(pending.promise);
    const observation = view.observe([row]);
    expect(view.availability(row)).toEqual({ hidden: row === legacy, reason: checking });
    if (failure === "absent") pending.resolve([]);
    else if (failure === "file") pending.resolve([entry(row.path!, false)]);
    else pending.reject(new Error(failure));
    await observation;
    expect(readLocal.mock.calls).toEqual([[parent(row)]]);
    expect(view.availability(row)).toEqual({
      hidden: false,
      reason:
        failure === "absent" || failure === "file"
          ? "This folder is missing or cannot be browsed in Workspace."
          : `This folder cannot be browsed right now. ${failure}`,
    });
  });

  it.each([
    [worktree, new Error("Error: Not a directory\nlong detail"), "Not a directory"],
    [scratch, "Permission denied", "Permission denied"],
    [worktree, { error: "private payload" }, "Refresh resources to check again."],
    [scratch, '  {"private":1}', "Refresh resources to check again."],
    [scratch, "[private]", "Refresh resources to check again."],
  ])(
    "retains unavailable $0.role when the missing check itself is denied (%s)",
    async (row, failure, detail) => {
      const view = setup();
      (row.source ? readSource : readLocal).mockRejectedValueOnce(failure);
      (row.source ? sourceMissing : localMissing).mockRejectedValueOnce(
        new Error("Missing check denied"),
      );
      await view.observe([row]);
      expect(view.availability(row)).toEqual({
        hidden: false,
        reason: `This folder cannot be browsed right now. ${detail}`,
      });
    },
  );

  it("retains a projected reason over missing and waits for pending legacy independently of source IO", async () => {
    const view = setup();
    const pending = deferred<FileTreeEntry[]>();
    readSource.mockReturnValueOnce(pending.promise);
    sourceMissing.mockResolvedValueOnce(true);
    const reason = "Conflicting checkout evidence";
    const projected = { ...worktree, reason };
    const observations = view.observe([projected, legacy, scratch]);
    await vi.waitFor(() => expect(view.availability(legacy)).toEqual(available));
    expect(view.availability(scratch)).toEqual(available);
    expect(view.availability(projected)).toEqual({ hidden: false, reason });
    pending.reject(new Error("Missing"));
    await observations;
    expect(view.availability(projected)).toEqual({ hidden: false, reason });
    expect(localMissing).not.toHaveBeenCalled();
  });

  it("coalesces reads across mounted surfaces, not their state or reopened observations", async () => {
    const view = setup();
    const pending = deferred<FileTreeEntry[]>();
    readSource.mockReturnValueOnce(pending.promise);
    const a = view.observe([worktree]);
    const b = view.observe([worktree], { owner: "cockpit" });
    expect(readSource).toHaveBeenCalledExactlyOnceWith(checkout.path, checkout.path);
    view.close();
    pending.resolve([]);
    await Promise.all([a, b]);
    expect(view.section()).toBeUndefined();
    expect(view.availability(worktree, "cockpit")).toEqual(available);
    await view.observe([worktree]);
    expect(readSource).toHaveBeenCalledTimes(2);
    for (const revealIdentity of ["catalog loading", "Git inventory retry", "new PR status"])
      await view.observe([{ ...worktree }], { revealIdentity });
    expect(readSource).toHaveBeenCalledTimes(2);
  });

  it.each(["refresh", "replacement", "task", "workspace", "workspace-aba", "close"])(
    "does not accept an obsolete observation after %s",
    async (change) => {
      const view = setup();
      const first = deferred<FileTreeEntry[]>();
      readSource.mockReturnValueOnce(first.promise);
      const old = view.observe([worktree]);
      const replacement = {
        ...worktree,
        path: "/somewhere-else",
        source: { ...checkout, path: "/somewhere-else" },
      };
      if (change === "refresh") await view.refresh();
      if (change === "replacement") await view.observe([replacement]);
      if (change === "task") await view.observe([replacement], { taskPath: next.path });
      if (change === "workspace" || change === "workspace-aba")
        view.store.dispatch(workspaceLoaded({ ...summary, root: "/another" }));
      if (change === "workspace-aba") {
        view.store.dispatch(workspaceLoaded(summary));
        await view.observe([worktree]);
      }
      if (change === "close") view.close();
      sourceMissing.mockResolvedValueOnce(true);
      first.reject(new Error("Obsolete missing"));
      await old;
      if (change === "refresh" || change === "workspace-aba")
        expect(view.availability(worktree)).toEqual(available);
      else if (change === "replacement" || change === "task") {
        expect(view.availability(replacement)).toEqual(available);
        expect(view.availability(worktree).reason).toBe(checking);
      } else expect(view.section()).toBeUndefined();
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
    },
  );

  it("retains a completed error throughout retry, accepting only the latest refresh", async () => {
    const view = setup();
    readSource.mockRejectedValueOnce(new Error("Denied"));
    await view.observe([worktree]);
    const blocked = view.availability(worktree);
    expect(blocked.reason).toMatch(/Denied/);
    const failed = deferred<FileTreeEntry[]>();
    const good = deferred<FileTreeEntry[]>();
    readSource.mockReturnValueOnce(failed.promise).mockReturnValueOnce(good.promise);
    const older = view.refresh();
    const current = view.refresh();
    expect(view.availability(worktree)).toEqual(blocked);
    failed.reject(new Error("Old failure"));
    await older;
    expect(view.availability(worktree)).toEqual(blocked);
    good.resolve([]);
    await current;
    expect(view.availability(worktree)).toEqual(available);
    expect(readSource).toHaveBeenCalledTimes(3);
  });
});

describe("reveal ownership", () => {
  it.each([
    "task",
    "rows",
    "reason",
    "close",
    "workspace",
    "new reveal",
    "other section closes",
    "browse",
  ])("settles a worktree reveal after %s", async (change) => {
    const view = setup();
    await view.observe([worktree]);
    if (change === "other section closes") await view.observe([worktree], { owner: "cockpit" });
    const read = deferred<FileTreeEntry[]>();
    readSource.mockReturnValueOnce(read.promise);
    const pending = view.reveal(worktree);
    await vi.waitFor(() =>
      expect(readSource).toHaveBeenCalledTimes(change === "other section closes" ? 3 : 2),
    );
    expect(view.section().reveal).toMatchObject({ rowId: worktree.id, error: null });
    if (change === "task") await view.observe([worktree], { taskPath: next.path });
    if (change === "rows" || change === "reason")
      await view.observe(
        change === "rows" ? [scratch] : [{ ...worktree, reason: "No longer admitted" }],
        { revealIdentity: change },
      );
    if (change === "close") view.close();
    if (change === "workspace") view.store.dispatch(workspaceLoaded({ ...summary, root: "/new" }));
    if (change === "new reveal") await view.reveal(worktree);
    if (change === "other section closes") view.close("cockpit");
    if (change === "browse") {
      view.store.dispatch(sidebarViewChanged("tasks"));
      expect(view.section().reveal?.error).toBeNull();
    }
    read.resolve([]);
    await pending;
    const selected =
      change === "new reveal" || change === "other section closes" ? checkout.path : null;
    expect(view.store.getState().sourceBrowser.selected).toBe(selected);
    expect(view.store.getState().uiPrefs.sidebarHidden).toBe(!selected);
    if (change === "browse")
      expect(view.section().reveal?.error).toMatch(/Browsing intent changed/);
    else expect(view.section()?.reveal).toBeUndefined();
  });

  it("refresh clears the last reveal error without replacing a pending reveal", async () => {
    const view = setup();
    await view.observe([worktree]);
    readSource.mockRejectedValueOnce(new Error("Deleted between display and click"));
    await view.reveal(worktree);
    expect(view.section().reveal?.error).toMatch(/Deleted between display and click/);
    expect(view.store.getState().sourceBrowser.selected).toBeNull();
    await view.refresh();
    expect(view.section().reveal).toBeUndefined();
    const read = deferred<FileTreeEntry[]>();
    readSource.mockReturnValueOnce(read.promise);
    const pending = view.reveal(worktree);
    await vi.waitFor(() => expect(readSource).toHaveBeenCalledTimes(4));
    await view.refresh();
    expect(view.section().reveal?.error).toBeNull();
    read.resolve([]);
    await pending;
    expect(view.store.getState().sourceBrowser.selected).toBe(checkout.path);
  });

  it.each([
    "valid",
    "no changes",
    "ambiguous",
    "catalog failed",
    "inventory failed",
    "branch replaced",
    "task absent",
  ])("rechecks exact Git membership on click: %s", async (change) => {
    const view = setup();
    await view.store.dispatch(loadSourceDirectory({ path: "pivan:sources" }));
    const statuses =
      change === "no changes"
        ? [resourceGit(checkout)]
        : change === "ambiguous"
          ? [status, status]
          : change === "branch replaced"
            ? [{ ...status, branch: "new" }]
            : [status];
    view.store.dispatch(allReposGitStatusRefreshed(statuses));
    view.store.dispatch(
      userOpenTaskResourceInGit({
        root,
        task: change === "task absent" ? { ...task, id: "T0003" } : task,
        row: worktree,
        repositories: repos,
        catalogError: change === "catalog failed" ? "Denied" : null,
        inventoryError: change === "inventory failed" ? "Denied" : null,
      }),
    );
    const state = view.store.getState();
    expect(state.uiPrefs.gitRepositoryReveal?.repoRoot ?? null).toBe(
      change === "valid" ? checkout.path : null,
    );
    expect(state.uiPrefs.sidebarHidden).toBe(change !== "valid");
    expect(state.sourceBrowser.selected).toBeNull();
    expect(readSource).not.toHaveBeenCalled();
  });
});
