import { invoke } from "../../../services/nativeTransport";
import type { AssistantTemplateCatalog } from "../domain/epicAssistantTemplates";

export function listEpicAssistantTemplates(expectedWorkspaceRoot: string, epicId: string) {
  return invoke<AssistantTemplateCatalog>("list_epic_assistant_templates", {
    expectedWorkspaceRoot,
    epicId,
  });
}
