import { invoke } from "./nativeTransport";

export type PromptTemplateId =
  | "questionnaire-clarification"
  | "guided-create-task"
  | "guided-create-image-retention"
  | "guided-create-autostart-handoff"
  | "epic-assistant"
  | "harness-sync-repair"
  | "local-harness-check-repair"
  | "kanban-dispatcher"
  | "cockpit-friction-proposal"
  | "cockpit-widget-analysis"
  | "storage-cleanup";

export type WorkspacePromptTemplate = {
  id: PromptTemplateId;
  relativePath: string;
  path: string;
  content: string;
};

export function readWorkspacePromptTemplate(id: PromptTemplateId) {
  return invoke<WorkspacePromptTemplate>("read_workspace_prompt_template", { id });
}
