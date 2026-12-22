import { useId } from "react";
import { useKeepAwake } from "../hooks/useKeepAwake";
import "./KeepAwakeButton.css";

const LID_LIMIT = "Closing the lid still lets it sleep.";

export function KeepAwakeButton() {
  const { status, error, saving, toggle } = useKeepAwake();
  const errorId = useId();
  const label = status?.holding
    ? `Keeping your Mac awake while sessions run. ${LID_LIMIT}`
    : status?.enabled
      ? `Keep Mac awake while sessions run: On. ${LID_LIMIT}`
      : status
        ? "Keep Mac awake while sessions run: Off"
        : error
          ? "Keep Mac awake while sessions run: Unavailable"
          : "Keep Mac awake while sessions run: Loading";

  return (
    <span className="keep-awake-control">
      <button
        type="button"
        className={`editor-action-btn keep-awake-toggle${status?.enabled ? " active" : ""}`}
        title={label}
        aria-label={label}
        aria-pressed={status?.enabled}
        aria-describedby={error ? errorId : undefined}
        disabled={!status || saving}
        onClick={() => void toggle()}
      >
        <svg
          viewBox="0 0 16 16"
          width="14"
          height="14"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        >
          <path d="M8 1.5v1m0 11v1m6.5-6.5h-1m-11 0h-1M3.4 3.4l.7.7m7.8 7.8.7.7m0-9.2-.7.7m-7.8 7.8-.7.7" />
          <circle cx="8" cy="8" r="3" fill={status?.holding ? "currentColor" : "none"} />
        </svg>
      </button>
      {error && (
        <span className="keep-awake-error" title={error} role="status" id={errorId}>
          <span aria-hidden="true">!</span>
          <span className="keep-awake-error-text">{error}</span>
        </span>
      )}
    </span>
  );
}
