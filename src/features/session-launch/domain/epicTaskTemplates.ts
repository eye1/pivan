export type EpicTaskTemplate = {
  id: `epic:${string}:${string}`;
  workspaceRoot: string;
  epicId: string;
  name: string;
  description: string;
  relativePath: string;
  guidance: string;
};

export type EpicTaskTemplateCatalog = {
  templates: EpicTaskTemplate[];
  diagnostics: { relativePath: string; message: string }[];
};

export function isEpicTaskTemplateId(id: string): id is EpicTaskTemplate["id"] {
  return /^epic:E\d{4,}:[A-Za-z0-9_-]{1,80}$/.test(id);
}
