import { invoke } from "@tauri-apps/api/core";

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
  | "cockpit-widget-analysis";

// Compatibility names/IPC are retained. These are app-owned compiled templates,
// never selected-workspace files or editable overrides.
export type WorkspacePromptTemplate = {
  id: PromptTemplateId;
  /** App asset identity, e.g. harness-prompts/epic-assistant.md. */
  relativePath: string;
  /** Logical pivan-bundled:// identity, not a canonical filesystem path. */
  path: string;
  content: string;
};

export function readWorkspacePromptTemplate(id: PromptTemplateId) {
  return invoke<WorkspacePromptTemplate>("read_workspace_prompt_template", { id });
}
