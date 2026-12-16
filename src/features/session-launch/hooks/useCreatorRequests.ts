import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { reconcileCreatorRequests } from "../state/creatorRequestThunks";

export function useCreatorRequests(enabled = true) {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  useEffect(() => {
    if (!enabled || !workspaceRoot) return;
    let disposed = false;
    let inFlight = false;
    const pollCreatorRequestsBestEffort = async () => {
      if (disposed || inFlight) return;
      inFlight = true;
      try {
        await dispatch(reconcileCreatorRequests({ workspaceRoot })).unwrap();
      } catch {
        return;
      } finally {
        inFlight = false;
      }
    };
    void pollCreatorRequestsBestEffort();
    const timer = setInterval(() => void pollCreatorRequestsBestEffort(), 1000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [dispatch, enabled, workspaceRoot]);
}
