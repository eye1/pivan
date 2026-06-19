import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { pollTrackedPrCi } from "../store/thunks/ciMonitorThunks";
import { collectTrackedPrTasks } from "../lib/ciMonitor";
import type { RootState } from "../store/store";

const CI_MONITOR_INTERVAL_MS = 5 * 60 * 1000;

export function useCiFailureMonitor() {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state: RootState) => state.workspace.summary);
  const inFlight = useAppSelector((state: RootState) => state.ciMonitor.inFlight);
  const inFlightRef = useRef(inFlight);

  useEffect(() => {
    inFlightRef.current = inFlight;
  }, [inFlight]);

  useEffect(() => {
    if (!workspace) return;
    if (collectTrackedPrTasks(workspace).length === 0) return;

    const pollIfVisible = () => {
      if (document.visibilityState === "hidden") return;
      if (inFlightRef.current) return;
      void dispatch(pollTrackedPrCi());
    };

    pollIfVisible();
    const id = window.setInterval(pollIfVisible, CI_MONITOR_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [dispatch, workspace]);
}
