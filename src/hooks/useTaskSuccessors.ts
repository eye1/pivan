import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { reconcileTaskSuccessors } from "../store/thunks/taskSuccessorThunks";
import { reconcileTaskStarts } from "../store/thunks/taskStartThunks";
import { notificationPush } from "../store/slices/uiPrefsSlice";

export function useTaskSuccessors() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  useEffect(() => {
    if (!workspaceRoot) return;
    let disposed = false;
    let inFlight = false;
    let notified = false;
    const reconcile = async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      try {
        await dispatch(reconcileTaskStarts({ workspaceRoot })).unwrap();
        await dispatch(reconcileTaskSuccessors({ workspaceRoot })).unwrap();
      } catch {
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
      clearInterval(timer);
    };
  }, [dispatch, workspaceRoot]);
}
