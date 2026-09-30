import "./WorkspaceDrift.css";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { selectWorkspaceDrift } from "../state/workspaceDriftSelectors";
import { recheckWorkspaceDrift } from "../state/workspaceDriftThunks";

export function WorkspaceDriftDetails() {
  const dispatch = useAppDispatch();
  const drift = useAppSelector(selectWorkspaceDrift);
  return (
    <section
      className="workspace-drift-details app-settings-section-card"
      aria-label="Current workspace template"
    >
      <div className="workspace-drift-heading">
        <h3 className="app-settings-section-title">Workspace template</h3>
        <p className="workspace-drift-status" role="status">
          {drift.label}
        </p>
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={!drift.canRecheck}
          onClick={() => void dispatch(recheckWorkspaceDrift())}
        >
          Recheck
        </button>
      </div>
      {(drift.warning || drift.error) && (
        <>
          <p className="app-setting-description">{drift.root}</p>
          {drift.checkedAt && (
            <p className="app-setting-description">Checked at: {drift.checkedAt}</p>
          )}
        </>
      )}
      {drift.error && <p role="alert">{drift.error}</p>}
      {drift.warning && drift.details.length > 0 && (
        <div className="workspace-drift-output">
          {drift.details.map((detail) => (
            <p key={detail}>{detail}</p>
          ))}
        </div>
      )}
    </section>
  );
}
