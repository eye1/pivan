import { isDoneTask } from "../../../parsers/status-helpers";
import type { EpicSummary, TaskSummary } from "../../../types";
import { closedWithinBadgeWindow } from "./taskTerminalTimestamp";

export function shouldShowFrictionBadge(task: TaskSummary): boolean {
  return (task.unprocessedFrictionCount ?? 0) >= 1;
}

export function closedFrictionFilesToWatch(epics: EpicSummary[], nowMs: number): string[] {
  return epics.flatMap(({ tasks }) =>
    tasks.flatMap((task) =>
      isDoneTask(task) &&
      task.unprocessedFrictionCount != null &&
      (shouldShowFrictionBadge(task) || closedWithinBadgeWindow(task, nowMs))
        ? [`${task.path}/friction.md`]
        : [],
    ),
  );
}
