import { openUrl } from "@tauri-apps/plugin-opener";
import { describeWorkspaceCiIndicator } from "../lib/workspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../types";

const TONE_CLASS = {
  success: "workspace-ci-indicator--success",
  pending: "workspace-ci-indicator--pending",
  danger: "workspace-ci-indicator--danger",
  warning: "workspace-ci-indicator--warning",
  unknown: "workspace-ci-indicator--unknown",
} as const;

export function WorkspaceCiIndicator({
  record,
  onRequestRepairSession,
}: {
  record: WorkspaceCiMonitorRecord | null;
  onRequestRepairSession?: () => void;
}) {
  const view = describeWorkspaceCiIndicator(record);
  if (!view.visible) return null;

  const canRequestRepair = Boolean(view.repairTarget && onRequestRepairSession);
  const className = `workspace-ci-indicator ${TONE_CLASS[view.tone]}${canRequestRepair ? " workspace-ci-indicator--repair" : ""}`;

  if (view.repairTarget && onRequestRepairSession) {
    return (
      <button
        type="button"
        className={className}
        title={view.tooltip}
        aria-label={`${view.ariaLabel}. Click to start local Check repair.`}
        onClick={onRequestRepairSession}
      >
        <span className="workspace-ci-indicator-dot" aria-hidden="true" />
        <span>{view.label}</span>
      </button>
    );
  }

  if (view.navigationTarget) {
    return (
      <button
        type="button"
        className={className}
        title={view.tooltip}
        aria-label={`${view.ariaLabel}. ${view.navigationTarget.label}`}
        onClick={() => void openUrl(view.navigationTarget!.url)}
      >
        <span className="workspace-ci-indicator-dot" aria-hidden="true" />
        <span>{view.label}</span>
      </button>
    );
  }

  return (
    <span
      className={className}
      title={view.tooltip}
      role="status"
      aria-label={`${view.ariaLabel}. ${view.repairTarget ? view.repairTarget.label : "No navigation target available"}`}
    >
      <span className="workspace-ci-indicator-dot" aria-hidden="true" />
      <span>{view.label}</span>
    </span>
  );
}
