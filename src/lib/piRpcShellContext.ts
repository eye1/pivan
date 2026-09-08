import type { EpicSummary, TaskSummary } from "../types";
import type { PiRpcShellContext } from "../services/piRpc";
import { isCanonicalTaskDirectory } from "./taskIdentity";

function taskEpicPath(taskPath: string): string | null {
  const match = taskPath.match(/^(.*\/epics\/E[0-9]{4}-[^/]+)\/T(?!0000)[0-9]{4}-[^/]+$/);
  return match?.[1] ?? null;
}

function taskEpicId(taskPath: string): string | null {
  return taskPath.match(/\/epics\/(E\d+)[^/]*\//)?.[1] ?? null;
}

export function buildTaskPiRpcShellContext(
  task: Pick<TaskSummary, "path">,
  extra: Partial<Pick<PiRpcShellContext, "repoName" | "repoPath">> = {},
): PiRpcShellContext {
  if (!isCanonicalTaskDirectory(task.path.split("/").pop() ?? ""))
    throw new Error("Task ID migration required: use a canonical T0001–T9999 task path.");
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
