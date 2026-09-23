import type { KanbanHitlGates } from "../../../shared/kanban";

/** Explicit Start choices shared by confirmation UI and app command composition. */
export type KanbanStartHitlGates = Required<KanbanHitlGates>;

/** GUI-only Start intent; never serialized into task metadata or prompts. */
export type KanbanStartNavigationOptions = {
  stayInKanban?: boolean;
};

export type KanbanStartSessionOverrides = {
  model?: { provider: string; id: string } | null;
  thinkingLevel?: string | null;
};
