import { isDoneTask } from "../../../parsers/status-helpers";
import type { EpicSummary, TaskSummary } from "../../../types";
import { closedWithinBadgeWindow } from "./taskTerminalTimestamp";

export function shouldShowFrictionBadge(task: TaskSummary, nowMs = Date.now()): boolean {
  return (
    (task.frictionEntryCount ?? 0) >= 1 &&
    (!isDoneTask(task) || closedWithinBadgeWindow(task, nowMs))
  );
}

export function recentClosedFrictionFiles(epics: EpicSummary[], nowMs: number): string[] {
  return epics.flatMap(({ tasks }) =>
    tasks.flatMap((task) =>
      task.frictionEntryCount != null && isDoneTask(task) && closedWithinBadgeWindow(task, nowMs)
        ? [`${task.path}/friction.md`]
        : [],
    ),
  );
}
