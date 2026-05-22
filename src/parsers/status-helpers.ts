import type { EpicSummary, TaskSummary } from "../types";

// Epic & task status helpers

export function isOngoingEpic(epic: EpicSummary) {
  const status = epic.statusText?.toLowerCase() ?? "";
  return status.includes("ongoing") || status.startsWith("🔵 active");
}

export function isCompletedEpic(epic: EpicSummary) {
  const status = epic.statusText?.toLowerCase() ?? "";
  return (
    status.startsWith("✅") ||
    status.includes("done") ||
    status.startsWith("❌") ||
    status.includes("cancelled")
  );
}

export function filterVisibleTasks(tasks: TaskSummary[], hideDone: boolean) {
  return hideDone ? tasks.filter((task) => !isDoneTask(task)) : tasks;
}

export function groupTasksByStatus(tasks: TaskSummary[]) {
  return {
    todo: tasks.filter(isTodoTask),
    active: tasks.filter(isActiveTask),
    done: tasks.filter(isDoneTask),
  };
}

export function computeEpicProgressPercent(tasks: TaskSummary[]) {
  const active = tasks.filter((t) => !isCancelledTask(t));
  if (active.length === 0) return 0;
  const total = active.reduce((sum, task) => sum + normalizeTaskProgressPercent(task), 0);
  return Math.round(total / active.length);
}

function normalizeTaskProgressPercent(task: TaskSummary) {
  if (typeof task.progressPercent === "number") return task.progressPercent;
  if (isDoneTask(task)) return 100;
  if (isActiveTask(task)) return 50;
  return 0;
}

function isTodoTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return (
    !status ||
    status.startsWith("🔴") ||
    status.startsWith("🔵") ||
    status.includes("not started") ||
    status.includes("todo") ||
    status.includes("proposed")
  );
}

export function isActiveTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  if (status.includes("not started")) return false;
  return (
    status.startsWith("🟡") ||
    status.includes("in progress") ||
    status.includes("active") ||
    status.includes("blocked")
  );
}

export function isDoneTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return status.startsWith("✅") || status.startsWith("❌") || status.includes("cancelled");
}

/** @public exported for unit tests */
export function isCancelledTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return status.startsWith("❌") || status.includes("cancelled");
}

export function compactStatus(statusText: string | null) {
  if (!statusText) return "Unknown";
  if (statusText.startsWith("✅")) return "Done";
  if (statusText.includes("Not started")) return "Not started";
  if (statusText.startsWith("🟡")) return "Active";
  if (statusText.startsWith("🔴")) return "Todo";
  if (statusText.startsWith("🔵")) return "Proposed";
  if (statusText.startsWith("❌")) return "Cancelled";
  return statusText;
}

export function statusToneClass(statusText: string | null) {
  if (!statusText) return "neutral";
  if (statusText.startsWith("✅")) return "done";
  if (statusText.includes("Not started")) return "todo";
  if (statusText.startsWith("🟡")) return "active";
  if (statusText.startsWith("🔴")) return "todo";
  if (statusText.startsWith("🔵")) return "proposed";
  return "neutral";
}
