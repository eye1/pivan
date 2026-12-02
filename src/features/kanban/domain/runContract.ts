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
