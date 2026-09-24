import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import { selectWorkspaceAutoSyncEnabled } from "../../../store/selectors/uiPrefsSelectors";

const FALLBACK_RECOVERY = { inFlight: false, lastCheckedAt: null, lastError: null };

export const selectNetworkAvailabilityOutage = (state: RootState) =>
  state.networkAvailability?.outage ?? null;
const selectNetworkAvailabilityRecovery = (state: RootState) =>
  state.networkAvailability?.recovery ?? FALLBACK_RECOVERY;

function formatTime(value: number): string {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export const selectNetworkAvailabilityIndicator = createSelector(
  [
    selectNetworkAvailabilityOutage,
    selectNetworkAvailabilityRecovery,
    selectWorkspaceAutoSyncEnabled,
  ],
  (outage, recovery, autoSyncEnabled) => {
    if (!outage) return { visible: false as const };

    const dependencyLabel =
      outage.dependency === "github-cli"
        ? "GitHub CLI"
        : outage.dependency === "git"
          ? "Git"
          : outage.dependency === "github"
            ? "GitHub"
            : "Network";
    const status = recovery.inFlight ? "checking" : "offline";
    const label = status === "checking" ? "Net checking" : "Net offline";
    const checkedText = recovery.lastCheckedAt
      ? `Last recovery check: ${formatTime(recovery.lastCheckedAt)}`
      : "Recovery check pending";
    const tooltip = [
      `${dependencyLabel} network unavailable (${outage.kind})`,
      `Source: ${outage.sourceAction}`,
      `Last failure: ${outage.lastFailureSummary}`,
      `Detected: ${formatTime(outage.lastFailedAt)}`,
      autoSyncEnabled
        ? checkedText
        : "Automatic Git recovery paused — workspace automatic sync is off or unavailable.",
      !autoSyncEnabled
        ? "The recorded network failure is retained; no recovery check was performed."
        : recovery.lastError
          ? `Last check: still unavailable — ${recovery.lastError}`
          : outage.recoveryHint,
    ].join("\n");

    return {
      visible: true as const,
      label,
      ariaLabel: `${dependencyLabel} network unavailable from ${outage.sourceAction}`,
      tooltip,
      status,
    };
  },
);
