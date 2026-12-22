import { listEpicTaskTemplates } from "../adapters/epicTaskTemplates";
import { useEpicTemplateCatalog } from "./useEpicTemplateCatalog";

export function useEpicTaskTemplates(
  workspaceRoot: string | undefined,
  epicId: string | undefined,
) {
  return useEpicTemplateCatalog(workspaceRoot, epicId, listEpicTaskTemplates);
}
