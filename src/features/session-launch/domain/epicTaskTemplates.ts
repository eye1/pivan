export type EpicLocalTemplate<Id extends string> = {
  id: Id;
  workspaceRoot: string;
  epicId: string;
  name: string;
  description: string;
  relativePath: string;
  guidance: string;
};

export type EpicTemplateCatalog<Template> = {
  templates: Template[];
  diagnostics: { relativePath: string; message: string }[];
};

export type EpicTaskTemplate = EpicLocalTemplate<`epic:${string}:${string}`>;
export type EpicTaskTemplateCatalog = EpicTemplateCatalog<EpicTaskTemplate>;

export function isEpicTaskTemplateId(id: string): id is EpicTaskTemplate["id"] {
  return /^epic:E\d{4,}:[A-Za-z0-9_-]{1,80}$/.test(id);
}
