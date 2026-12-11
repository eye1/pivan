import { nanoid, type ThunkAction, type UnknownAction } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import type { TaskSummary } from "../../../types";
import type { KanbanRepository } from "../../../shared/kanban";
import { readSourceDirectory, sourceDirectoryMissing } from "../../../services/sourceBrowser";
import { readWorkspaceDirectory, workspaceDirectoryMissing } from "../../../services/workspace";
import { gitRepositoryRevealed } from "../../../store/slices/uiPrefsSlice";
import { gitRepositoryRevealReason, selectReposWithChanges } from "../../git/state/gitSelectors";
import { loadSourceDirectory, revealDirectoryInFileBrowser } from "../../workspace";
import { projectTaskSources, taskScratchPath, type TaskResource } from "../model/taskResources";
import {
  taskResourceSlice,
  type DirectoryObservation,
  type ResourceRead,
  type ResourceSection,
  type ResourceTarget,
} from "./taskResourceSlice";

export const SOURCES_ROOT = "pivan:sources";
const actions = taskResourceSlice.actions;
type ResourceThunk<Result = void> = ThunkAction<Result, RootState, unknown, UnknownAction>;
type ReadPool = Map<string, Promise<DirectoryObservation>>;
const readPools = new WeakMap<() => RootState, ReadPool>();
const revealControllers = new WeakMap<() => RootState, Map<string, AbortController>>();
const missingParentEntry = "This folder is missing or cannot be browsed in Workspace.";

export function calmDiagnostic(error: unknown): string {
  const detail = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (detail.trimStart().startsWith("{") || detail.trimStart().startsWith("[")) return "";
  return detail
    .replace(/^(?:Error:\s*)+/i, "")
    .split(/[\r\n]/)[0]
    .slice(0, 240)
    .trim();
}

function targetKey(row: Pick<TaskResource, "path" | "source" | "branch" | "role">) {
  return JSON.stringify([row.path, row.source, row.branch, row.role]);
}

async function inspectDirectory(root: string, { role, source, path }: ResourceTarget) {
  try {
    if (role === "Artifacts" || role === "Legacy content") {
      const entries = await readWorkspaceDirectory(path.slice(0, path.lastIndexOf("/")));
      if (!entries.some((entry) => entry.path === path && entry.isDirectory))
        throw new Error(missingParentEntry);
    }
    if (source) await readSourceDirectory(source.path, path);
    else await readWorkspaceDirectory(path);
    return { missing: false, reason: null };
  } catch (error) {
    const missing = await (
      source ? sourceDirectoryMissing(source.path) : workspaceDirectoryMissing(root, path)
    ).catch(() => false);
    const detail = calmDiagnostic(error);
    return {
      missing: missing === true,
      reason:
        detail === missingParentEntry
          ? detail
          : `This folder cannot be browsed right now.${detail ? ` ${detail}` : " Refresh resources to check again."}`,
    };
  }
}

function runReads(
  owner: string,
  root: string,
  reads: ResourceRead[],
  fresh: boolean,
): ResourceThunk<Promise<void>> {
  return async (dispatch, getState) => {
    const pool = readPools.get(getState) ?? new Map();
    readPools.set(getState, pool);
    const { generation } = getState().sourceBrowser;
    await Promise.all(
      reads.map(async ({ key, request, target }) => {
        const readKey = JSON.stringify([generation, root, target.source?.path, target.path]);
        let pending = fresh ? undefined : pool.get(readKey);
        if (!pending) {
          const started = inspectDirectory(root, target).finally(() => {
            if (pool.get(readKey) === started) pool.delete(readKey);
          });
          pool.set(readKey, started);
          pending = started;
        }
        const result = await pending;
        const state = getState();
        if (state.workspace.summary?.root === root)
          dispatch(actions.observationReceived({ owner, key, request, result }));
      }),
    );
  };
}

export function observeTaskResources({
  owner,
  root,
  taskPath,
  revealIdentity,
  rows,
}: {
  owner: string;
  root: string | null;
  taskPath: string;
  revealIdentity: string;
  rows: TaskResource[];
}): ResourceThunk<Promise<void>> {
  return (dispatch, getState) => {
    const previous = getState().taskResources[owner];
    const sameContext = previous?.root === root && previous.taskPath === taskPath;
    if (!sameContext || previous.revealIdentity !== revealIdentity)
      revealControllers.get(getState)?.get(owner)?.abort();
    const targets = new Map<string, ResourceTarget>();
    if (root)
      for (const { role, source, path, branch } of rows) {
        if (path) {
          const target = { role, source, path, branch };
          targets.set(targetKey(target), target);
        }
      }
    const reads: ResourceRead[] = [];
    for (const [key, target] of targets) {
      if (!sameContext || !previous.observations[key])
        reads.push({ key, target, request: nanoid() });
    }
    dispatch(
      actions.targetsObserved({
        owner,
        root,
        taskPath,
        revealIdentity,
        keys: [...targets.keys()],
        reads,
      }),
    );
    return root ? dispatch(runReads(owner, root, reads, false)) : Promise.resolve();
  };
}

export function closeTaskResources(owner: string): ResourceThunk {
  return (dispatch, getState) => {
    revealControllers.get(getState)?.get(owner)?.abort();
    dispatch(actions.sectionClosed(owner));
  };
}

export function refreshTaskResources(owner: string): ResourceThunk<Promise<void>> {
  return (dispatch, getState) => {
    const section = getState().taskResources[owner];
    if (!section?.root || getState().workspace.summary?.root !== section.root)
      return Promise.resolve();
    const reads = Object.values(section.observations).map(({ key, target }) => ({
      key,
      target,
      request: nanoid(),
    }));
    dispatch(actions.refreshStarted({ owner, reads }));
    void dispatch(loadSourceDirectory({ path: SOURCES_ROOT }));
    return dispatch(runReads(owner, section.root, reads, true));
  };
}

export function taskResourceAvailability(section: ResourceSection | undefined, row: TaskResource) {
  const observation = section?.observations[targetKey(row)]?.result;
  return {
    hidden:
      (!row.reason && observation?.missing === true) ||
      (row.role === "Legacy content" && !observation),
    reason: row.reason ?? (observation ? observation.reason : "Checking directory availability…"),
  };
}

export function userOpenTaskResourceInGit({
  root,
  task,
  row,
  repositories,
  catalogError,
  inventoryError,
}: {
  root: string | null;
  task: TaskSummary;
  row: TaskResource;
  repositories: readonly KanbanRepository[];
  catalogError: string | null;
  inventoryError: string | null;
}): ResourceThunk {
  return (dispatch, getState) => {
    const state = getState();
    if (
      !root ||
      state.workspace.summary?.root !== root ||
      !taskScratchPath(state.workspace.summary, task) ||
      catalogError ||
      inventoryError ||
      state.sourceBrowser.errors[SOURCES_ROOT] ||
      !state.sourceBrowser.catalogLoaded ||
      gitRepositoryRevealReason(selectReposWithChanges(state), row.path)
    )
      return;
    const current = projectTaskSources(
      repositories,
      state.sourceBrowser.catalog,
      state.git.inventory,
      null,
    ).find((candidate) => candidate.id === row.id && candidate.path === row.path);
    if (!current || current.reason || !current.path || current.role !== "Worktree") return;
    dispatch(
      gitRepositoryRevealed({ workspaceRoot: root, taskPath: task.path, repoRoot: current.path }),
    );
  };
}

export function userRevealTaskResource({
  owner,
  root,
  task,
  row,
}: {
  owner: string;
  root: string | null;
  task: TaskSummary;
  row: TaskResource;
}): ResourceThunk<Promise<void>> {
  return async (dispatch, getState) => {
    const before = getState();
    const section = before.taskResources[owner];
    if (
      !root ||
      !row.path ||
      section?.root !== root ||
      section.taskPath !== task.path ||
      before.workspace.summary?.root !== root ||
      !taskScratchPath(before.workspace.summary, task)
    )
      return;
    const controllers = revealControllers.get(getState) ?? new Map<string, AbortController>();
    revealControllers.set(getState, controllers);
    controllers.get(owner)?.abort();
    const controller = new AbortController();
    controllers.set(owner, controller);
    const request = nanoid();
    const settle = (error: string | null) =>
      dispatch(actions.revealSettled({ owner, request, error }));
    dispatch(actions.revealStarted({ owner, reveal: { request, rowId: row.id, error: null } }));
    let error = null;
    try {
      await dispatch(
        revealDirectoryInFileBrowser(
          row.source
            ? { workspaceRoot: root, path: row.path, source: row.source, branch: row.branch }
            : { workspaceRoot: root, path: row.path },
          { signal: controller.signal },
        ),
      ).unwrap();
    } catch (failure) {
      error = `Reveal failed: ${failure instanceof Error ? failure.message : JSON.stringify(failure)}`;
    } finally {
      if (controllers.get(owner) === controller) controllers.delete(owner);
    }
    if (!controller.signal.aborted) settle(error);
  };
}
