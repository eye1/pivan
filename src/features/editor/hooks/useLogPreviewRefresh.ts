import { useEffect } from "react";
import type { LogPreviewTab } from "../../../shared/editorTabs";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { isWindowDisplayed } from "../../../services/window";
import { startLogRefresh } from "../application/logRefresh";
import { logSnapshot, publishLogSnapshot } from "../state/logPreviewThunks";
import { logRefreshCancelled } from "../state/tabsSlice";

/** Mounted only for the displayed viewer. Visibility is a fact, not tab intent. */
export function useLogPreviewRefresh(tab: LogPreviewTab) {
  const dispatch = useAppDispatch();
  const owner = useAppSelector((state) => state.workspace.summary);
  const { workspace, path, lifetime, id, autoRefresh, refreshRequest } = tab;
  const shouldRead = autoRefresh || refreshRequest !== tab.refreshSettled;
  useEffect(() => {
    if (!shouldRead || owner?.root !== workspace) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;
    let disposed = false;
    let reportedVisibilityFailure = false;
    const nativeVisible = async () => {
      try {
        return await isWindowDisplayed();
      } catch (error) {
        if (!reportedVisibilityFailure) {
          reportedVisibilityFailure = true;
          console.warn("Unable to determine log viewer window visibility", error);
        }
        return false;
      }
    };
    const visible = () => document.visibilityState === "visible";
    const stop = () => {
      dispose?.();
      dispose = undefined;
      // Consume one-shot requests even if hidden before their first read.
      cancelled = true;
      dispatch(logRefreshCancelled({ tabId: id, lifetime, request: refreshRequest }));
    };
    const reconcile = () => {
      if (disposed) return;
      if (!visible()) {
        stop();
        return;
      }
      if (dispose || (!autoRefresh && cancelled)) return;
      let stopped = false;
      const stopRefresh = startLogRefresh({
        key: lifetime,
        automatic: autoRefresh,
        read: async () => {
          // WebKit visibilitychange can lag native minimization. Never admit log
          // IO on unknown/hidden native state, including delayed readback/remount.
          if (!(await nativeVisible()) || stopped || !visible()) return null;
          const snapshot = await logSnapshot(workspace, path);
          if (stopped || !visible()) return null;
          if (!(await nativeVisible()) || stopped || !visible()) return null;
          return snapshot;
        },
        publish: (snapshot) => {
          if (!visible()) return;
          void dispatch(
            publishLogSnapshot(
              {
                tabId: id,
                lifetime,
                workspace,
                request: refreshRequest,
                automatic: autoRefresh,
                snapshot,
              },
              owner,
            ),
          );
        },
        schedule: (callback, delay) => setTimeout(callback, delay),
        cancel: (timer) => clearTimeout(timer),
      });
      dispose = () => {
        stopped = true;
        stopRefresh();
      };
    };
    document.addEventListener("visibilitychange", reconcile);
    reconcile();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", reconcile);
      stop();
    };
  }, [dispatch, id, lifetime, path, workspace, owner, shouldRead, autoRefresh, refreshRequest]);
}
