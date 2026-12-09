import type { TaskSummary } from "../../../types";
import { parseImplementationTimestamp } from "./kanbanImplementationTimestamp";

const CLOSED_BADGE_WINDOW_MS = 72 * 60 * 60 * 1000;

export function closedWithinBadgeWindow(task: TaskSummary, nowMs: number): boolean {
  const terminalAt = readTaskTerminalTimestamp(task);
  return terminalAt !== null && terminalAt >= nowMs - CLOSED_BADGE_WINDOW_MS;
}

function parseTerminalSummaryTime(value: string | null | undefined): number | null {
  const instant = parseImplementationTimestamp(value);
  if (instant !== null) return instant;
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/.test(value)) return null;
  if (parseImplementationTimestamp(`${value}Z`) === null) return null;
  const localTime = Date.parse(value);
  return Number.isFinite(localTime) ? localTime : null;
}

export function readTaskTerminalTimestamp(
  task: Pick<TaskSummary, "kanban" | "terminalAt" | "completedAt" | "statusText">,
): number | null {
  const latestTransition = (task.kanban?.transitions ?? []).reduce<number | null>(
    (latest, event) => {
      const lane = event.toLane?.trim();
      if (lane !== "Done" && lane !== "Cancelled") return latest;
      const at = parseImplementationTimestamp(event.at);
      return at !== null && (latest === null || at > latest) ? at : latest;
    },
    null,
  );
  return (
    latestTransition ??
    parseTerminalSummaryTime(task.terminalAt) ??
    (task.statusText?.startsWith("✅") ? parseTerminalSummaryTime(task.completedAt) : null)
  );
}
