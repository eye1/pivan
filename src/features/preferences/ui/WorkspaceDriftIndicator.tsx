import { useWorkspaceDriftCheck } from "../hooks/useWorkspaceDriftCheck";
import "./WorkspaceDrift.css";

// The parent keys this local owner by selected root, so no previous-root facts render.
export function WorkspaceDriftIndicator({ root }: { root: string | null }) {
  const { state, recheck } = useWorkspaceDriftCheck(root);
  const report = state.status === "checked" ? state.report : null;
  const missing = report?.missingRequiredFiles ?? [];
  const changed = report?.changedRequiredFiles ?? [];
  const driftCount = missing.length + changed.length;
  const unavailable = state.status === "unavailable";
  const label = !root
    ? "Not checked — no selected workspace"
    : state.status === "checking"
      ? "Checking…"
      : unavailable
        ? "Check unavailable"
        : report
          ? driftCount
            ? `${missing.length} missing · ${changed.length} changed`
            : "Up to date"
          : "Not checked";
  const paths = [
    ...missing.map((path) => ({ path, kind: "Missing" })),
    ...changed.map((path) => ({ path, kind: "Changed" })),
  ];

  return (
    <div className="workspace-drift-indicator" aria-label="Workspace template">
      <div className="workspace-drift-heading">
        <span>Template</span>
        <span
          className="workspace-drift-status"
          data-status={
            unavailable ? "unavailable" : report ? (driftCount ? "drift" : "clean") : state.status
          }
          role="status"
        >
          {label}
        </span>
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={!root || state.status === "checking"}
          onClick={recheck}
          title="Read-only check of scaffold-owned files; no workspace files are changed"
        >
          Recheck
        </button>
      </div>
      {(driftCount > 0 || unavailable) && (
        <details className="workspace-drift-details">
          <summary>Template check details</summary>
          <p>{root}</p>
          <p>Read-only. Mutable workspace content and workspace-only extras are not checked.</p>
          {state.status === "unavailable" ? (
            <p role="alert">{state.error}</p>
          ) : (
            <>
              <ul>
                {paths.slice(0, 8).map(({ path, kind }) => (
                  <li key={path}>
                    {kind}: {path.slice(0, 240)}
                  </li>
                ))}
              </ul>
              {paths.length > 8 && <p>{paths.length - 8} more owned paths differ.</p>}
            </>
          )}
        </details>
      )}
    </div>
  );
}
