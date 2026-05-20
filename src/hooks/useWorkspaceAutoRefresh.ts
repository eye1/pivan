// Initial workspace load + window-focus refresh (throttled).
// Extracted from useAppLifecycle (effects #1 and #4).
import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { refreshWorkspaceSummary } from "../store/thunks/workspaceThunks";
import {
  loadWorkspaceFromCurrentDirectory,
} from "../store/thunks/workspaceThunks";
import {
  selectSelectedEpicId,
  selectSelectedTaskPath,
  selectBrowsedTaskPath,
} from "../store/selectors/selectionSelectors";
import type { RootState } from "../store/store";

export function useWorkspaceAutoRefresh() {
  const dispatch = useAppDispatch();
  const lastWorkspaceRefreshAtRef = useRef<number>(0);

  const selectedEpicId = useAppSelector(selectSelectedEpicId);
  const selectedTaskPath = useAppSelector(selectSelectedTaskPath);
  const browsedTaskPath = useAppSelector(selectBrowsedTaskPath);
  const expandedPaths = useAppSelector((s: RootState) => s.workspace.expandedPaths);

  // Effect #1: Initial workspace load on mount
  useEffect(() => {
    void dispatch(loadWorkspaceFromCurrentDirectory());
    // Intended to run once on mount — dispatch is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Effect #4: Window focus → workspace refresh with 1500ms throttle
  useEffect(() => {
    const maybeRefreshWorkspace = () => {
      const now = Date.now();
      if (now - lastWorkspaceRefreshAtRef.current < 1500) {
        return;
      }
      lastWorkspaceRefreshAtRef.current = now;
      void dispatch(refreshWorkspaceSummary());
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        maybeRefreshWorkspace();
      }
    };

    window.addEventListener("focus", maybeRefreshWorkspace);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("focus", maybeRefreshWorkspace);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [dispatch, selectedEpicId, selectedTaskPath, browsedTaskPath, expandedPaths]);
}
