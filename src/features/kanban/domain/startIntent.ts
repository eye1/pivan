import type { KanbanHitlGates } from "../../../shared/kanban";

export type KanbanStartHitlGates = Required<KanbanHitlGates>;

export type KanbanStartNavigationOptions = {
  stayInKanban?: boolean;
};

export type KanbanStartSessionOverrides = {
  model?: { provider: string; id: string } | null;
  thinkingLevel?: string | null;
};
