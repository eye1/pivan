import { invoke } from "@tauri-apps/api/core";

export type PromptTemplateId =
  | "guided-create-task"
  | "epic-assistant"
  | "harness-sync-repair"
  | "artifact-backup-setup"
  | "local-harness-check-repair"
  | "remote-ci-repair"
  | "kanban-dispatcher"
  | "kanban-preflight-resume"
  | "kanban-running-resume"
  | "kanban-clean-session-resume"
  | "kanban-interrupted-resume"
  | "kanban-transition-resume";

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
