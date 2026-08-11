import type { EpicSummary, TaskSummary } from "../types";
import type { PiRpcShellContext } from "../services/piRpc";

function taskEpicPath(taskPath: string): string | null {
  const match = taskPath.match(/^(.*\/epics\/[^/]+)\/T\d[^/]*$/);
  return match?.[1] ?? null;
}

function taskEpicId(taskPath: string): string | null {
  return taskPath.match(/\/epics\/(E\d+)[^/]*\//)?.[1] ?? null;
}

export function buildTaskPiRpcShellContext(
  task: Pick<TaskSummary, "path">,
  extra: Partial<Pick<PiRpcShellContext, "repoName" | "repoPath">> = {},
): PiRpcShellContext {
  return {
    taskPath: task.path,
    epicId: taskEpicId(task.path),
    epicPath: taskEpicPath(task.path),
    ...extra,
  };
}

export function buildEpicPiRpcShellContext(
  epic: Pick<EpicSummary, "id" | "path">,
): PiRpcShellContext {
  return {
    epicId: epic.id,
    epicPath: epic.path,
  };
}
