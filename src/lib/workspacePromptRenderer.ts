import type { PromptTemplateId, WorkspacePromptTemplate } from "../services/promptTemplates";

export type PromptRenderValues = Record<string, string | number | boolean | null | undefined>;

const PLACEHOLDER_PATTERN = /{{\s*([A-Za-z0-9_]+)\s*}}/g;

export class PromptTemplateRenderError extends Error {
  constructor(
    message: string,
    readonly templateId: PromptTemplateId,
    readonly relativePath: string,
  ) {
    super(`Prompt template ${templateId} (${relativePath}) is invalid: ${message}`);
    this.name = "PromptTemplateRenderError";
  }
}

function stringifyPromptValue(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

export function renderWorkspacePromptTemplate(
  template: WorkspacePromptTemplate,
  allowedKeys: readonly string[],
  requiredKeys: readonly string[],
  values: PromptRenderValues,
): string {
  const allowed = new Set(allowedKeys);
  const required = new Set(requiredKeys);
  for (const key of Object.keys(values)) {
    if (!allowed.has(key)) {
      throw new PromptTemplateRenderError(
        `unexpected supplied value ${JSON.stringify(key)}`,
        template.id,
        template.relativePath,
      );
    }
  }
  for (const key of required) {
    if (!(key in values)) {
      throw new PromptTemplateRenderError(
        `missing required value ${JSON.stringify(key)}`,
        template.id,
        template.relativePath,
      );
    }
  }

  const contentWithoutValidPlaceholders = template.content.replace(PLACEHOLDER_PATTERN, "");
  if (
    contentWithoutValidPlaceholders.includes("{{") ||
    contentWithoutValidPlaceholders.includes("}}")
  ) {
    throw new PromptTemplateRenderError(
      "contains unresolved placeholder syntax",
      template.id,
      template.relativePath,
    );
  }

  const seen = new Set<string>();
  const rendered = template.content.replace(PLACEHOLDER_PATTERN, (_match, key: string) => {
    seen.add(key);
    if (!allowed.has(key)) {
      throw new PromptTemplateRenderError(
        `unknown placeholder ${JSON.stringify(key)}`,
        template.id,
        template.relativePath,
      );
    }
    return stringifyPromptValue(values[key]);
  });

  for (const key of required) {
    if (!seen.has(key)) {
      throw new PromptTemplateRenderError(
        `required placeholder ${JSON.stringify(key)} is not present`,
        template.id,
        template.relativePath,
      );
    }
  }
  return rendered;
}
