import { useState } from "react";
import { listEpicAssistantTemplates } from "../adapters/epicAssistantTemplates";
import {
  COORDINATOR_TEMPLATE_ID,
  type EpicAssistantTemplate,
} from "../domain/epicAssistantTemplates";
import { useEpicTemplateCatalog } from "./useEpicTemplateCatalog";

export function useEpicAssistantTemplate(
  workspaceRoot: string | undefined,
  epicId: string | undefined,
) {
  const [picked, setPicked] = useState<EpicAssistantTemplate>();
  const result = useEpicTemplateCatalog(workspaceRoot, epicId, listEpicAssistantTemplates);
  const selection =
    picked === COORDINATOR_TEMPLATE_ID || (picked && result.catalog.templates.includes(picked))
      ? picked
      : undefined;
  return {
    ...result,
    selection,
    stale: Boolean(picked && !selection),
    onChange: (id: string) =>
      setPicked(
        id === COORDINATOR_TEMPLATE_ID
          ? id
          : result.catalog.templates.find((item) => item.id === id),
      ),
  };
}
