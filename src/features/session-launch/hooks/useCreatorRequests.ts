import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { reconcileCreatorRequests } from "../state/creatorRequestThunks";

/** App lifetime reconciliation publishes session facts, never navigation intent. */
export function useCreatorRequests(enabled = true) {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  useEffect(() => {
    if (!enabled || !workspaceRoot) return;
    let disposed = false;
    let inFlight = false;
    const reconcile = async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      try {
        await dispatch(reconcileCreatorRequests({ workspaceRoot })).unwrap();
      } catch {
        // No pending input is a normal old-app state. The requesting helper owns
        // actionable capability/unknown recovery; never invent a replacement launch.
      } finally {
        inFlight = false;
      }
    };
    void reconcile();
    const timer = setInterval(() => {
      void reconcile();
    }, 1000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [dispatch, enabled, workspaceRoot]);
}
