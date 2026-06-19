import { describeWorkspaceCiIndicator } from "../lib/workspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../types";

const TONE_CLASS = {
  muted: "workspace-ci-indicator--muted",
  pending: "workspace-ci-indicator--pending",
  danger: "workspace-ci-indicator--danger",
  warning: "workspace-ci-indicator--warning",
  unknown: "workspace-ci-indicator--unknown",
} as const;

export function WorkspaceCiIndicator({ record }: { record: WorkspaceCiMonitorRecord | null }) {
  const view = describeWorkspaceCiIndicator(record);
  const className = `workspace-ci-indicator ${TONE_CLASS[view.tone]}`;

  if (record?.runUrl) {
    return (
      <button
        type="button"
        className={className}
        title={view.tooltip}
        aria-label={`${view.ariaLabel}. Open run`}
        onClick={() => window.open(record.runUrl!, "_blank", "noopener,noreferrer")}
      >
        <span className="workspace-ci-indicator-dot" aria-hidden="true" />
        <span>{view.label}</span>
      </button>
    );
  }

  return (
    <span className={className} title={view.tooltip} role="status" aria-label={view.ariaLabel}>
      <span className="workspace-ci-indicator-dot" aria-hidden="true" />
      <span>{view.label}</span>
    </span>
  );
}
