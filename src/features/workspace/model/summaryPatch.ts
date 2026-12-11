import type {
  EpicSummary,
  TaskSummary,
  WorkspaceSummary,
  WorkspaceSummaryPatch,
} from "../../../types";

function parentOf(path: string): string {
  return path.slice(0, path.lastIndexOf("/"));
}

function compareNativePaths(a: { path: string }, b: { path: string }): number {
  const left = Array.from(a.path);
  const right = Array.from(b.path);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const difference = left[i].codePointAt(0)! - right[i].codePointAt(0)!;
    if (difference) return difference;
  }
  return left.length - right.length;
}

function mergeByPath<T extends { path: string }>(
  prior: T[],
  upserts: Map<string, T>,
  removed: Set<string>,
  order?: string[] | null,
): T[] | null {
  if (!upserts.size && !removed.size && !order) return prior;
  const byPath = new Map(prior.map((entry) => [entry.path, entry]));
  for (const path of removed) byPath.delete(path);
  let added = false;
  for (const [path, entry] of upserts) {
    added ||= !byPath.has(path);
    byPath.set(path, entry);
  }
  const merged: T[] = [];
  for (const path of order ?? byPath.keys()) {
    const entry = byPath.get(path);
    if (!entry) return null;
    merged.push(entry);
  }
  if (!order && added) merged.sort(compareNativePaths);
  return merged.length === prior.length && merged.every((entry, i) => entry === prior[i])
    ? prior
    : merged;
}

export function applyWorkspaceSummaryPatch(
  prior: WorkspaceSummary,
  patch: WorkspaceSummaryPatch,
): WorkspaceSummary | null {
  if (patch.root !== prior.root) return null;
  const knownEpics = new Map(prior.epics.map((epic) => [epic.path, epic]));
  const headers = new Map(patch.epics.map((epic) => [epic.path, epic]));
  const tasksByEpic = new Map<string, Map<string, TaskSummary>>();
  const removedByEpic = new Map<string, Set<string>>();
  for (const task of patch.tasks) {
    const path = parentOf(task.path);
    const tasks = tasksByEpic.get(path) ?? new Map<string, TaskSummary>();
    tasks.set(task.path, task);
    tasksByEpic.set(path, tasks);
  }
  for (const task of patch.removedTaskPaths) {
    const path = parentOf(task);
    const removed = removedByEpic.get(path) ?? new Set<string>();
    removed.add(task);
    removedByEpic.set(path, removed);
  }
  const changedEpics = new Set([
    ...headers.keys(),
    ...tasksByEpic.keys(),
    ...removedByEpic.keys(),
    ...Object.keys(patch.taskOrders),
  ]);
  const removedEpics = new Set(patch.removedEpicPaths);
  const upserts = new Map<string, EpicSummary>();
  for (const path of changedEpics) {
    if (removedEpics.has(path)) continue;
    const known = knownEpics.get(path);
    const header = headers.get(path);
    const epic = header ?? known;
    if (!epic) {
      if (tasksByEpic.has(path) || patch.taskOrders[path]) return null;
      continue;
    }
    const previousTasks = known?.tasks ?? [];
    const tasks = mergeByPath(
      previousTasks,
      tasksByEpic.get(path) ?? new Map(),
      removedByEpic.get(path) ?? new Set(),
      patch.taskOrders[path],
    );
    if (!tasks) return null;
    if (!known || tasks !== previousTasks || epic.statusText !== known.statusText) {
      upserts.set(path, { ...epic, tasks });
    }
  }
  const epics = mergeByPath(prior.epics, upserts, removedEpics, patch.epicOrder);
  if (!epics) return null;
  if (epics === prior.epics && !patch.repos && !patch.historicalTaskPaths) return prior;
  return {
    ...prior,
    epics,
    repos: patch.repos ?? prior.repos,
    historicalTaskPaths: patch.historicalTaskPaths ?? prior.historicalTaskPaths,
  };
}
