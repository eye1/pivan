import type { KanbanTask as TaskSummary } from "./runContract";

export function formatTaskPiSessionLabel(task: Pick<TaskSummary, "id" | "slug">): string {
  return `${task.id} ${task.slug}`;
}
