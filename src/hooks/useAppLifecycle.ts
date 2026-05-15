/* eslint-disable react-hooks/exhaustive-deps */
/*
 * rationale: this file co-locates app-level effects (harness listener start, file watcher,
 * workspace refresh, file-search autofocus, diff-path sync). Each effect intentionally omits
 * stable deps (dispatch, refs, store) and cross-cutting selectors to avoid re-subscribing on
 * every unrelated state change. A file-level disable replaces 5 per-effect `exhaustive-deps`
 * comments — equivalent to the individual suppressions present before T067 consolidation.
 */
import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { store } from "../store/store";
import { startHarnessListener } from "../store/harnessListener";
import { startFileWatcherListener } from "../store/fileWatcherListener";
import { loadAllGitStatus, loadDiff } from "../store/thunks/gitThunks";
import {
  loadWorkspaceFromCurrentDirectory,
  refreshWorkspaceSummary,
} from "../store/thunks/workspaceThunks";
import { gitDiffPathSelected, gitDiffNoticeSet } from "../store/slices/gitSlice";
import {
  selectSelectedEpicId,
  selectSelectedTaskPath,
  selectBrowsedTaskPath,
} from "../store/selectors/selectionSelectors";
import { selectVisibleTabs } from "../store/selectors/tabsSelectors";
import { selectAllReposGitStatus } from "../store/selectors/gitSelectors";
import type { RootState } from "../store/store";

interface UseAppLifecycleParams {
  fileSearchInputRef: React.RefObject<HTMLInputElement | null>;
  isFileSearchVisible: boolean;
}

export function useAppLifecycle({
  fileSearchInputRef,
  isFileSearchVisible,
}: UseAppLifecycleParams) {
  const dispatch = useAppDispatch();
  const lastWorkspaceRefreshAtRef = useRef<number>(0);

  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const selectedEpicId = useAppSelector(selectSelectedEpicId);
  const selectedTaskPath = useAppSelector(selectSelectedTaskPath);
  const browsedTaskPath = useAppSelector(selectBrowsedTaskPath);
  const expandedPaths = useAppSelector((s: RootState) => s.workspace.expandedPaths);
  const activeTab = useAppSelector((s: RootState) => {
    const id = s.tabs.activeTabId;
    return id ? s.tabs.byId[id] : undefined;
  });
  const selectedDiffPath = useAppSelector((s: RootState) => s.git.selectedDiffPath);
  const openTabsList = useAppSelector(selectVisibleTabs);
  const allReposGitStatus = useAppSelector(selectAllReposGitStatus);

  useEffect(() => {
    void dispatch(loadWorkspaceFromCurrentDirectory());
  }, []);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    startHarnessListener(store.dispatch, store.getState).then((fn) => {
      if (!cancelled) cleanup = fn;
      else fn();
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    startFileWatcherListener(store.dispatch, store.getState).then((fn) => {
      if (!cancelled) cleanup = fn;
      else fn();
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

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
  }, [selectedEpicId, selectedTaskPath, browsedTaskPath, expandedPaths]);

  useEffect(() => {
    if (!workspace || allReposGitStatus !== null) return;
    void dispatch(loadAllGitStatus());
  }, [workspace, allReposGitStatus]);

  useEffect(() => {
    if (!isFileSearchVisible) return;
    fileSearchInputRef.current?.focus();
  }, [isFileSearchVisible]);

  // T084 Phase 2 — auto-open cockpit is now done directly from harnessThunks processLiveTaskEvent

  useEffect(() => {
    if (activeTab?.kind === "git-diff") {
      if (selectedDiffPath !== activeTab.path) {
        dispatch(gitDiffPathSelected(activeTab.path));
      }
      void dispatch(loadDiff({ path: activeTab.path, openTabs: openTabsList }));
      return;
    }
    if (!selectedDiffPath) {
      dispatch(gitDiffNoticeSet(null));
    }
  }, [activeTab?.kind, activeTab?.path, selectedDiffPath, openTabsList]);
}
