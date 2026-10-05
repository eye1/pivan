import type { HistoricalKanban, KanbanMetadata } from "../../../shared/kanban";
/** Only task facts read by Start/Resume; no workspace/store/service DTO ownership. */
export type KanbanTask = {
  id: string;
  slug: string;
  path: string;
  statusText: string | null;
  taskCreationState?: "creating" | "finalized" | null;
  kanban?: KanbanMetadata | null;
  historicalKanban?: HistoricalKanban | null;
};
export type TaskStartClaim = { sessionId: string; requestId: string };
