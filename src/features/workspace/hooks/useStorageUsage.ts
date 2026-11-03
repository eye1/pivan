import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { getStorageUsage } from "../../../services/storageUsage";
import { storageUsageReceived } from "../state/workspaceSlice";

/** App-selected-workspace projection lifetime, never a scan scheduler.
 * Completion-delayed passive reads stay single-flight and reject disposed A→B→A IO.
 */
export function useStorageUsage() {
  const dispatch = useAppDispatch();
  const root = useAppSelector((state) => state.workspace.summary?.root ?? null);
  useEffect(() => {
    if (!root) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const snapshot = await getStorageUsage();
        if (!disposed) dispatch(storageUsageReceived({ root, snapshot, error: null }));
      } catch (error) {
        if (!disposed)
          dispatch(
            storageUsageReceived({ root, snapshot: null, error: String(error).slice(0, 500) }),
          );
      } finally {
        if (!disposed) timer = setTimeout(() => void read(), 5000);
      }
    };
    void read();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [dispatch, root]);
}
