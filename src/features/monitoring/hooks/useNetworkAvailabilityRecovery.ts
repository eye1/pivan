import { useEffect } from "react";
import { observeJob, markJobInactive } from "../../../lib/schedulerObservations";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { selectNetworkAvailabilityOutage } from "../state/networkAvailabilitySelectors";
import { selectWorkspaceAutoSyncEnabled } from "../../../store/selectors/uiPrefsSelectors";
import { runNetworkAvailabilityRecoveryCheck } from "../state/networkAvailabilityThunks";

const NETWORK_RECOVERY_CHECK_INTERVAL_MS = 60_000;

export function useNetworkAvailabilityRecovery() {
  const dispatch = useAppDispatch();
  const outage = useAppSelector(selectNetworkAvailabilityOutage);
  const autoSyncEnabled = useAppSelector(selectWorkspaceAutoSyncEnabled);
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);

  useEffect(() => {
    if (!outage || !autoSyncEnabled) return;

    const timer = window.setInterval(() => {
      void dispatch(runNetworkAvailabilityRecoveryCheck());
    }, NETWORK_RECOVERY_CHECK_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [dispatch, outage, autoSyncEnabled]);

  useEffect(() => {
    if (!outage || !autoSyncEnabled) return;
    observeJob("network-recovery", workspaceRoot);
    return () => markJobInactive("network-recovery", workspaceRoot);
  }, [outage, autoSyncEnabled, workspaceRoot]);
}
