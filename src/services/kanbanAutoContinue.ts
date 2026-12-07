import type { DefaultPiModel } from "../shared/piModel";
import { invoke } from "./nativeTransport";

export type KanbanAutoContinueSettings = {
  cap: number;
  escalationModel: DefaultPiModel | null;
};

export function getKanbanAutoContinue() {
  return invoke<KanbanAutoContinueSettings>("get_kanban_auto_continue");
}

export function saveKanbanAutoContinue(settings: KanbanAutoContinueSettings) {
  return invoke<KanbanAutoContinueSettings>("save_kanban_auto_continue", { settings });
}
