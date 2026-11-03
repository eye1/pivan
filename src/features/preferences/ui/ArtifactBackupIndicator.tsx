import { useRef, useState } from "react";
import { ArtifactBackupRecovery, type RecoveryScope } from "./ArtifactBackupRecovery";
import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import { useAppSelector } from "../../../store/hooks";
import { CopyableStatusTooltip } from "../../../components/CopyableStatusTooltip";
import { artifactBackupIssue } from "../domain/artifactBackupIssue";

const selectIssue = createSelector(
  [
    (state: RootState) => state.workspace.summary?.root ?? null,
    (state: RootState) => state.uiPrefs.artifactBackup,
  ],
  (root, projection) =>
    artifactBackupIssue(root, projection, (at) => new Date(at).toLocaleString()),
);

export function ArtifactBackupIndicator() {
  const view = useAppSelector(selectIssue);
  const [scope, setScope] = useState<RecoveryScope | null>(null);
  const trigger = useRef<HTMLSpanElement>(null);
  return (
    <>
      {view && (
        <CopyableStatusTooltip
          hint="Artifact backup needs attention."
          tooltip={view.tooltip}
          footerAction={
            view.recoveryScope
              ? { label: "Reconnect Drive", onClick: () => setScope(view.recoveryScope) }
              : undefined
          }
        >
          <span
            ref={trigger}
            className="artifact-backup-indicator"
            role="status"
            aria-label={view.ariaLabel}
          >
            <span className="artifact-backup-indicator-dot" aria-hidden="true" />
            <span>{view.label}</span>
          </span>
        </CopyableStatusTooltip>
      )}
      {scope && (
        <ArtifactBackupRecovery
          scope={scope}
          onClose={() => {
            setScope(null);
            trigger.current?.focus();
          }}
        />
      )}
    </>
  );
}
