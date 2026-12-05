import { useEffect, useState } from "react";
import {
  getWorkspaceSourceAvailable,
  setWorkspaceSourceAvailable,
} from "../../../services/workspace";

export function WorkspaceSourceAvailableSetting({
  workspaceRoot,
}: {
  workspaceRoot: string | null;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceRoot) return;
    let active = true;
    void getWorkspaceSourceAvailable(workspaceRoot).then(
      (value) => {
        if (active) setEnabled(value);
      },
      (reason: unknown) => {
        if (active) setError(`Could not load the source setting: ${String(reason)}`);
      },
    );
    return () => {
      active = false;
    };
  }, [workspaceRoot]);

  async function save(nextEnabled: boolean) {
    if (!workspaceRoot || enabled === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      setEnabled(await setWorkspaceSourceAvailable(workspaceRoot, nextEnabled));
    } catch (reason) {
      setError(`Could not save the source setting: ${String(reason)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <label className="app-setting-row">
        <span className="app-setting-copy">
          <span id="workspace-source-available-label" className="app-setting-label">
            Pivan source available for changes
          </span>
          <span id="workspace-source-available-description" className="app-setting-description">
            Turn on if you can change Pivan’s source, for example in a fork. Applies to new AI
            sessions in this workspace.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-labelledby="workspace-source-available-label"
          aria-describedby="workspace-source-available-description"
          checked={enabled === true}
          disabled={enabled === null || saving}
          onChange={(event) => void save(event.currentTarget.checked)}
        />
      </label>
      {workspaceRoot && !error && (saving || enabled === null) && (
        <p role="status">{saving ? "Saving source setting…" : "Loading source setting…"}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
