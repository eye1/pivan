import { useEffect, useState } from "react";
import type { EpicTaskTemplateCatalog } from "../domain/epicTaskTemplates";
import { listEpicTaskTemplates } from "../adapters/epicTaskTemplates";

const EMPTY_CATALOG: EpicTaskTemplateCatalog = { templates: [], diagnostics: [] };

// Dialog-local read snapshot; no persisted selection or live filesystem watcher.
export function useEpicTaskTemplates(
  workspaceRoot: string | undefined,
  epicId: string | undefined,
) {
  const key = workspaceRoot && epicId ? JSON.stringify([workspaceRoot, epicId]) : null;
  const [loaded, setLoaded] = useState<{
    key: string | null;
    catalog: EpicTaskTemplateCatalog | null;
    error?: string;
  }>({ key, catalog: null });
  // Reset at the target boundary, including New epic, before any child can submit.
  if (loaded.key !== key) setLoaded({ key, catalog: null });
  useEffect(() => {
    if (!workspaceRoot || !epicId || !key) return;
    let cancelled = false;
    void listEpicTaskTemplates(workspaceRoot, epicId).then(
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
  }, [workspaceRoot, epicId, key]);
  const current = key && loaded?.key === key ? loaded : null;
  return {
    catalog: current?.catalog ?? EMPTY_CATALOG,
    loading: Boolean(key && !current?.catalog),
    error: current?.error,
  };
}
