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
  if (!view) return null;
  return (
    <CopyableStatusTooltip tooltip={view.tooltip}>
      <span className="artifact-backup-indicator" role="status" aria-label={view.ariaLabel}>
        <span className="artifact-backup-indicator-dot" aria-hidden="true" />
        <span>{view.label}</span>
      </span>
    </CopyableStatusTooltip>
  );
}
