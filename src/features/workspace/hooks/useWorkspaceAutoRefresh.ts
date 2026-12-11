import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { refreshWorkspaceSummary } from "../state/workspaceThunks";
import { loadWorkspaceFromCurrentDirectory } from "../state/workspaceThunks";
import {
  selectSelectedEpicId,
  selectSelectedTaskPath,
  selectBrowsedTaskPath,
} from "../state/selectionSelectors";
import type { RootState } from "../../../store/store";

export function useWorkspaceAutoRefresh() {
  const dispatch = useAppDispatch();
  const lastWorkspaceRefreshAtRef = useRef<number>(0);

  const selectedEpicId = useAppSelector(selectSelectedEpicId);
  const selectedTaskPath = useAppSelector(selectSelectedTaskPath);
  const browsedTaskPath = useAppSelector(selectBrowsedTaskPath);
  const expandedPaths = useAppSelector((s: RootState) => s.workspace.expandedPaths);
  const root = useAppSelector((state) => state.workspace.summary?.root);

  useEffect(() => {
    void dispatch(loadWorkspaceFromCurrentDirectory());
  }, [dispatch]);

  useEffect(() => {
    if (!root) return;
    const timer = window.setInterval(
      () => void dispatch(refreshWorkspaceSummary()),
      60 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
  }, [dispatch, root]);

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
