import { useEffect } from "react";
import { useAppSelector } from "../../store/hooks";
import {
  startTaskRetentionScheduler,
  stopTaskRetentionScheduler,
} from "../../services/taskRetention";

/** Selected-workspace lifetime only: never conditional on Pi or Remote CI work. */
export function useTaskRetention() {
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);

  useEffect(() => {
    if (!workspaceRoot) return;
    const runId = crypto.randomUUID();
    void startTaskRetentionScheduler(workspaceRoot, runId).catch((error: unknown) => {
      console.error("Task retention scheduler unavailable", error);
    });
    return () => {
      void stopTaskRetentionScheduler(workspaceRoot, runId).catch((error: unknown) => {
        console.error("Task retention scheduler stop failed", error);
      });
    };
  }, [workspaceRoot]);
}
