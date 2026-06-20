/**
 * Shared optional Pi session override shape used by both the Kanban Start task
 * dialog and the guided Create task dialog. Structurally identical to
 * `KanbanStartSessionOverrides`; kept generic here so guided Create task code
 * does not import Kanban scheduler semantics, and so store thunks do not
 * depend on component modules.
 */
export type PiSessionOverrides = {
  model?: { provider: string; id: string } | null;
  thinkingLevel?: string | null;
};
