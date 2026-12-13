import { useEffect } from "react";
import type { LogPreviewTab } from "../../../shared/editorTabs";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { isWindowDisplayed } from "../../../services/window";
import { observeLogRefresh, wantsLogRefresh } from "../application/logRefresh";
import { logSnapshot, publishLogSnapshot } from "../state/logPreviewThunks";
import { logRefreshCancelled } from "../state/tabsSlice";

export function useLogPreviewRefresh(tab: LogPreviewTab) {
  const dispatch = useAppDispatch();
  const owner = useAppSelector((state) => state.workspace.summary);
  const { workspace, path, lifetime, id, autoRefresh, refreshRequest } = tab;
  const shouldRead = wantsLogRefresh(tab);
  useEffect(
    () =>
      observeLogRefresh({
        key: lifetime,
        automatic: autoRefresh,
        shouldRead,
        workspace,
        selectedRoot: owner?.root,
        documentVisible: () => document.visibilityState === "visible",
        subscribe: (listener) => {
          document.addEventListener("visibilitychange", listener);
          return () => document.removeEventListener("visibilitychange", listener);
        },
        windowDisplayed: isWindowDisplayed,
        visibilityFailed: (error) =>
          console.warn("Unable to determine log viewer window visibility", error),
        read: () => logSnapshot(workspace, path),
        publish: (snapshot) => {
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
        cancelled: () =>
          dispatch(logRefreshCancelled({ tabId: id, lifetime, request: refreshRequest })),
        schedule: (callback, delay) => setTimeout(callback, delay),
        cancel: (timer) => clearTimeout(timer),
      }),
    [dispatch, id, lifetime, path, workspace, owner, shouldRead, autoRefresh, refreshRequest],
  );
}
