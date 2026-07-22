import { invoke } from "@tauri-apps/api/core";

export type PromptTemplateId =
  | "guided-create-task"
  | "epic-assistant"
  | "harness-sync-repair"
  | "local-harness-check-repair"
  | "remote-ci-repair"
  | "kanban-dispatcher"
  | "kanban-preflight-resume"
  | "kanban-running-resume"
  | "kanban-clean-session-resume"
  | "kanban-interrupted-resume"
  | "kanban-transition-resume";

export type WorkspacePromptTemplate = {
  id: PromptTemplateId;
  relativePath: string;
  path: string;
  content: string;
};

export function readWorkspacePromptTemplate(id: PromptTemplateId) {
  return invoke<WorkspacePromptTemplate>("read_workspace_prompt_template", { id });
}
