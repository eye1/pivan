import { invoke } from "../../../services/nativeTransport";
import type { EpicTaskTemplateCatalog } from "../domain/epicTaskTemplates";

export function listEpicTaskTemplates(expectedWorkspaceRoot: string, epicId: string) {
  return invoke<EpicTaskTemplateCatalog>("list_epic_task_templates", {
    expectedWorkspaceRoot,
    epicId,
  });
}
