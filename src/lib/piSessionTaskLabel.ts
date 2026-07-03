import type { TaskSummary } from "../types";

export function formatTaskPiSessionLabel(task: Pick<TaskSummary, "id" | "slug">): string {
  return `${task.id} ${task.slug}`;
}
