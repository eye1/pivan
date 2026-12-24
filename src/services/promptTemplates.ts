import { invoke } from "./nativeTransport";

export type PromptTemplateId =
  | "questionnaire-clarification"
  | "operator-stop-messages"
  | "guided-create-task"
  | "guided-create-image-retention"
  | "guided-create-autostart-handoff"
  | "epic-assistant"
  | "epic-assistant-epic-context"
  | "epic-assistant-no-epic"
  | "duty-session"
  | "coordinator-assistant"
  | "improvement-coordinator-assistant"
  | "coordinator-setup"
  | "harness-sync-repair"
  | "local-harness-check-repair"
  | "kanban-dispatcher"
  | "cockpit-friction-proposal"
  | "cockpit-widget-analysis"
  | "storage-cleanup"
  | "task-reviewer";

export type BundledPromptTemplate = {
  id: PromptTemplateId;
  relativePath: string;
  path: string;
  content: string;
};

export function readBundledPromptTemplate(id: PromptTemplateId) {
  return invoke<BundledPromptTemplate>("read_bundled_prompt_template", { id });
}
