import "./WorkspaceDrift.css";
import { useAppSelector } from "../../../store/hooks";
import { selectWorkspaceDrift } from "../state/workspaceDriftSelectors";

export function WorkspaceDriftBanner() {
  const drift = useAppSelector(selectWorkspaceDrift);
  if (!drift.warning) return null;
  return (
    <aside className="workspace-drift-banner" role="status" aria-label="Workspace template warning">
      <strong>{drift.label}.</strong> You can keep working. Open App Settings or About for details
      and Recheck.
    </aside>
  );
}
