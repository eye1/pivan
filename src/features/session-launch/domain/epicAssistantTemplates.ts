import type { EpicLocalTemplate, EpicTemplateCatalog } from "./epicTaskTemplates";

export const BUILT_IN_EPIC_ASSISTANT_TEMPLATES = {
  "builtin:coordinator": {
    name: "Coordinator",
    description: "Set up a coordinated run across several tasks.",
    promptId: "coordinator-assistant",
  },
  "builtin:improvement-coordinator": {
    name: "Improvement coordinator",
    description: "Choose which improvement task types to run for this epic.",
    promptId: "improvement-coordinator-assistant",
  },
} as const;

type BuiltInAssistantTemplateId = keyof typeof BUILT_IN_EPIC_ASSISTANT_TEMPLATES;
type LocalAssistantTemplate = EpicLocalTemplate<`assistant:${string}:${string}`>;

export type AssistantTemplateCatalog = EpicTemplateCatalog<LocalAssistantTemplate>;
export type EpicAssistantTemplate = BuiltInAssistantTemplateId | LocalAssistantTemplate;

export function isBuiltInAssistantTemplateId(id: string): id is BuiltInAssistantTemplateId {
  return Object.prototype.hasOwnProperty.call(BUILT_IN_EPIC_ASSISTANT_TEMPLATES, id);
}
