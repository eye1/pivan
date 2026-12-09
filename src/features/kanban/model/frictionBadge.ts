import { isDoneTask } from "../../../parsers/status-helpers";
import type { EpicSummary, TaskSummary } from "../../../types";
import { readTaskTerminalTimestamp } from "./taskTerminalTimestamp";

const FRICTION_BADGE_CLOSED_WINDOW_MS = 72 * 60 * 60 * 1000;

function isRecentlyClosed(task: TaskSummary, nowMs: number): boolean {
  const terminalAt = readTaskTerminalTimestamp(task);
  return terminalAt !== null && terminalAt >= nowMs - FRICTION_BADGE_CLOSED_WINDOW_MS;
}

export function shouldShowFrictionBadge(task: TaskSummary, nowMs = Date.now()): boolean {
  return (
    (task.frictionEntryCount ?? 0) >= 1 && (!isDoneTask(task) || isRecentlyClosed(task, nowMs))
  );
}

export function recentClosedFrictionFiles(epics: EpicSummary[], nowMs: number): string[] {
  return epics.flatMap(({ tasks }) =>
    tasks.flatMap((task) =>
      task.frictionEntryCount != null && isDoneTask(task) && isRecentlyClosed(task, nowMs)
        ? [`${task.path}/friction.md`]
        : [],
    ),
  );
}
