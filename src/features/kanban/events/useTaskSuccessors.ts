import { useEffect } from "react";
import { observeJob } from "../../../lib/schedulerObservations";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { reconcileTaskSuccessors } from "./taskSuccessorThunks";
import { reconcileTaskStarts } from "./taskStartThunks";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";

export function useTaskSuccessors(enabled = true) {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  useEffect(() => {
    if (!enabled || !workspaceRoot) return;
    let disposed = false;
    let inFlight = false;
    let notified = false;
    const observer = observeJob("task-reconcile", workspaceRoot);
    const reconcile = async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      const attempt = observer.start();
      try {
        const starts = await dispatch(reconcileTaskStarts({ workspaceRoot })).unwrap();
        const successors = await dispatch(reconcileTaskSuccessors({ workspaceRoot })).unwrap();
        observer.finish(
          attempt,
          disposed ? "cancelled" : starts && successors ? "success" : "failure",
        );
      } catch {
        observer.finish(attempt, disposed ? "cancelled" : "failure");
        if (!disposed && !notified) {
          notified = true;
          dispatch(
            notificationPush({
              id: "task-successor-unavailable",
              type: "warning",
              message:
                "Successor reconciliation unavailable. Inspect retained handoff evidence and app/runtime compatibility; do not blindly retry Start.",
            }),
          );
        }
      } finally {
        inFlight = false;
      }
    };
    void reconcile();
    const timer = setInterval(() => {
      void reconcile();
    }, 2000);
    return () => {
      disposed = true;
      observer.dispose();
      clearInterval(timer);
    };
  }, [dispatch, enabled, workspaceRoot]);
}
