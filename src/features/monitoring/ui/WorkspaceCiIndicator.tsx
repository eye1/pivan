import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import {
  describeWorkspaceCiIndicator,
  type WorkspaceCiIndicatorView,
} from "../domain/workspaceCiIndicator";
import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";
import { CopyableStatusTooltip } from "../../../components/CopyableStatusTooltip";

const WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS = 60_000;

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

  return (
    <DelayedWorkspaceCiIndicatorView view={view} onRequestRepairSession={onRequestRepairSession} />
  );
}

function DelayedWorkspaceCiIndicatorView({
  view,
  onRequestRepairSession,
}: {
  view: WorkspaceCiIndicatorView;
  onRequestRepairSession?: () => void;
}) {
  const [admitted, setAdmitted] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setAdmitted(true);
    }, WORKSPACE_CI_ERROR_PERSISTENCE_DELAY_MS);

    return () => clearTimeout(timer);
  }, []);

  if (!admitted) return null;

  const canRequestRepair = Boolean(view.repairTarget && onRequestRepairSession);
  const content = view.localSummary ? (
    <span className="local-check-details">
      <strong>Local Check {view.state}</strong>
      <span>{view.localSummary}</span>
      {canRequestRepair && <span>Click to open repair session.</span>}
      <details className="local-check-technical">
        <summary>Technical details</summary>
        <span className="local-check-technical-text" tabIndex={0}>
          {view.tooltip}
        </span>
      </details>
    </span>
  ) : undefined;
  const className = `workspace-ci-indicator ${TONE_CLASS[view.tone]}${canRequestRepair ? " workspace-ci-indicator--repair" : ""}`;

  if (view.repairTarget && onRequestRepairSession) {
    return (
      <CopyableStatusTooltip
        hint="Local checks need attention."
        tooltip={view.tooltip}
        content={content}
      >
        <button
          type="button"
          className={className}
          aria-label={`${view.ariaLabel}. Click to open repair session.`}
          onClick={onRequestRepairSession}
        >
          <span>{view.label}</span>
        </button>
      </CopyableStatusTooltip>
    );
  }

  if (view.navigationTarget) {
    return (
      <CopyableStatusTooltip hint="Open local check result." tooltip={view.tooltip}>
        <button
          type="button"
          className={className}
          aria-label={`${view.ariaLabel}. ${view.navigationTarget.label}`}
          onClick={() => void openUrl(view.navigationTarget!.url)}
        >
          <span>{view.label}</span>
        </button>
      </CopyableStatusTooltip>
    );
  }

  return (
    <CopyableStatusTooltip
      hint="Local checks need attention."
      tooltip={view.tooltip}
      content={content}
    >
      <span
        className={className}
        role="status"
        aria-label={`${view.ariaLabel}. No navigation target available`}
      >
        <span>{view.label}</span>
      </span>
    </CopyableStatusTooltip>
  );
}
