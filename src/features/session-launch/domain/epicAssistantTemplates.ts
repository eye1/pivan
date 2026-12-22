import type { EpicLocalTemplate, EpicTemplateCatalog } from "./epicTaskTemplates";

export const COORDINATOR_TEMPLATE_ID = "builtin:coordinator";

type LocalAssistantTemplate = EpicLocalTemplate<`assistant:${string}:${string}`>;

export type AssistantTemplateCatalog = EpicTemplateCatalog<LocalAssistantTemplate>;
export type EpicAssistantTemplate = typeof COORDINATOR_TEMPLATE_ID | LocalAssistantTemplate;
