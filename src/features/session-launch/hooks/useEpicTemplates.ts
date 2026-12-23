import { useEffect, useState } from "react";
import { listEpicAssistantTemplates } from "../adapters/epicAssistantTemplates";
import { listEpicTaskTemplates } from "../adapters/epicTaskTemplates";
import {
  isBuiltInAssistantTemplateId,
  type EpicAssistantTemplate,
} from "../domain/epicAssistantTemplates";
import type { EpicTemplateCatalog } from "../domain/epicTaskTemplates";

const EMPTY_CATALOG: EpicTemplateCatalog<never> = { templates: [], diagnostics: [] };

function useEpicTemplateCatalog<Template>(
  workspaceRoot: string | undefined,
  epicId: string | undefined,
  listTemplates: (root: string, epicId: string) => Promise<EpicTemplateCatalog<Template>>,
) {
  const key = workspaceRoot && epicId ? JSON.stringify([workspaceRoot, epicId]) : null;
  const [loaded, setLoaded] = useState<{
    key: string | null;
    catalog: EpicTemplateCatalog<Template> | null;
    error?: string;
  }>({ key, catalog: null });
  if (loaded.key !== key) setLoaded({ key, catalog: null });
  useEffect(() => {
    if (!workspaceRoot || !epicId || !key) return;
    let cancelled = false;
    void listTemplates(workspaceRoot, epicId).then(
      (catalog) => {
        if (!cancelled) setLoaded({ key, catalog });
      },
      (error: unknown) => {
        if (!cancelled) setLoaded({ key, catalog: EMPTY_CATALOG, error: String(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot, epicId, key, listTemplates]);
  const current = key && loaded.key === key ? loaded : null;
  return {
    catalog: current?.catalog ?? EMPTY_CATALOG,
    loading: Boolean(key && !current?.catalog),
    error: current?.error,
  };
}

export function useEpicTaskTemplates(
  workspaceRoot: string | undefined,
  epicId: string | undefined,
) {
  return useEpicTemplateCatalog(workspaceRoot, epicId, listEpicTaskTemplates);
}

export function useEpicAssistantTemplate(
  workspaceRoot: string | undefined,
  epicId: string | undefined,
) {
  const [picked, setPicked] = useState<EpicAssistantTemplate>();
  const result = useEpicTemplateCatalog(workspaceRoot, epicId, listEpicAssistantTemplates);
  const selection =
    typeof picked === "string" || (picked && result.catalog.templates.includes(picked))
      ? picked
      : undefined;
  return {
    ...result,
    selection,
    stale: Boolean(picked && !selection),
    onChange: (id: string) =>
      setPicked(
        isBuiltInAssistantTemplateId(id)
          ? id
          : result.catalog.templates.find((item) => item.id === id),
      ),
  } as const;
}
