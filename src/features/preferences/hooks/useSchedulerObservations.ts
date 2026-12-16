import { useEffect, useState } from "react";
import { getSchedulerObservations } from "../../../services/scheduler";
import { readFrontendSchedulerObservations } from "../../../lib/schedulerObservations";
import { projectSchedulerRows, type JobObservation } from "../../../shared/schedulerObservations";

export function useSchedulerObservations(workspaceRoot: string | null) {
  const [snapshot, setSnapshot] = useState<{
    native: JobObservation[];
    frontend: JobObservation[];
    nativeAvailable: boolean;
    error: string | null;
  }>({ native: [], frontend: [], nativeAvailable: false, error: "Loading native collection…" });
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = async () => {
      let native: JobObservation[] = [];
      let nativeAvailable = false;
      let error: string | null = null;
      try {
        native = await getSchedulerObservations();
        nativeAvailable = true;
      } catch {
        error =
          "Native collection unavailable. Job execution health is unknown; no jobs were requested.";
      }
      if (disposed) return;
      setSnapshot({
        native,
        frontend: readFrontendSchedulerObservations(),
        nativeAvailable,
        error,
      });
      timer = setTimeout(() => void refresh(), 2000);
    };
    void refresh();
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, []);
  return {
    rows: projectSchedulerRows(
      [...snapshot.native, ...snapshot.frontend],
      workspaceRoot,
      snapshot.nativeAvailable,
    ),
    error: snapshot.error,
  };
}
