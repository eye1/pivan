// Test-only access to the compiled harness-prompts assets (the single source of truth).
// Production reads them through the native corpus IPC; tests read the same files.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PromptTemplateId, WorkspacePromptTemplate } from "../../services/promptTemplates";
import type { GuidedCreateTaskPromptAssets } from "../../features/session-launch/prompts/guidedCreateTaskPromptAssembly";

const root = resolve(__dirname, "../../../src-tauri/harness-prompts");

export function bundledGuidedCreatePrompts(): GuidedCreateTaskPromptAssets {
  return {
    task: bundledPrompt("guided-create-task"),
    imageRetention: bundledPrompt("guided-create-image-retention"),
    autostartHandoff: bundledPrompt("guided-create-autostart-handoff"),
  };
}

export function bundledPrompt(id: PromptTemplateId): WorkspacePromptTemplate {
  return {
    id,
    relativePath: `harness-prompts/${id}.md`,
    path: `pivan-bundled://harness-prompts/${id}.md`,
    content: readFileSync(resolve(root, `${id}.md`), "utf8"),
  };
}
