import type { KanbanMetadata } from "../../../shared/kanban";
export type KanbanTask = {
  id: string;
  slug: string;
  path: string;
  statusText: string | null;
  taskCreationState?: "creating" | "finalized" | null;
  kanban?: KanbanMetadata | null;
};
export type TaskStartClaim = { sessionId: string; requestId: string };
export type TaskStarter = { sessionId: string; duty: boolean };

export function taskStarterLabel({ sessionId, duty }: TaskStarter): string {
  return `${duty ? "Duty" : "epic assistant"} session ${sessionId}`;
}
