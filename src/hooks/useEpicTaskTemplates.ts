import { useEffect, useState } from "react";
import type { EpicTaskTemplateCatalog } from "../lib/epicTaskTemplates";
import { listEpicTaskTemplates } from "../services/epicTaskTemplates";

const EMPTY_CATALOG: EpicTaskTemplateCatalog = { templates: [], diagnostics: [] };

// Dialog-local read snapshot; no persisted selection or live filesystem watcher.
export function useEpicTaskTemplates(
  workspaceRoot: string | undefined,
  epicId: string | undefined,
) {
  const [loaded, setLoaded] = useState<{
    key: string;
    catalog: EpicTaskTemplateCatalog;
    error?: string;
  } | null>(null);
  const key = workspaceRoot && epicId ? JSON.stringify([workspaceRoot, epicId]) : null;
  useEffect(() => {
    if (!workspaceRoot || !epicId || !key) return;
    let cancelled = false;
    setLoaded(null);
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
    loading: Boolean(key && !current),
    error: current?.error,
  };
}
