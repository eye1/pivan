import { useId } from "react";
import type { KeepAwakeStatus } from "../../../services/keepAwake";
import { useKeepAwake } from "../hooks/useKeepAwake";
import "./KeepAwakeButton.css";

const NAME = "Keep Mac awake while sessions run";
const HOLDING = "Keeping your Mac awake while sessions run";

function describe(status: KeepAwakeStatus | null, unavailable: boolean): string {
  if (!status) return `${NAME}: ${unavailable ? "Unavailable" : "Loading"}`;
  if (status.holding) {
    if (status.lid === "covered") return `${HOLDING}, even with the lid closed.`;
    if (status.lid === "onBattery") {
      return `${HOLDING}. On battery, closing the lid lets it sleep.`;
    }
    return `${HOLDING}. Closing the lid lets it sleep.`;
  }
  return status.enabled ? `${NAME}: On. With the lid closed, this needs AC power.` : `${NAME}: Off`;
}

export function KeepAwakeButton() {
  const { status, error, saving, toggle } = useKeepAwake();
  const errorId = useId();
  const label = describe(status, Boolean(error));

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
