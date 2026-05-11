import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { store } from "../store/store";
import { startHarnessListener } from "../store/harnessListener";
import { startFileWatcherListener } from "../store/fileWatcherListener";
import { loadGitStatus, loadDiff } from "../store/thunks/gitThunks";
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
import { selectGitContextPath } from "../store/selectors/gitSelectors";
import type { RootState } from "../store/store";

interface UseAppLifecycleParams {
  setIsWhatsLeftExpanded: (v: boolean) => void;
  fileSearchInputRef: React.RefObject<HTMLInputElement | null>;
  isFileSearchVisible: boolean;
}

export function useAppLifecycle({
  setIsWhatsLeftExpanded,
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
  const activeTabId = useAppSelector((s: RootState) => s.tabs.activeTabId);
  const activeTab = useAppSelector((s: RootState) => {
    const id = s.tabs.activeTabId;
    return id ? s.tabs.byId[id] : undefined;
  });
  const selectedDiffPath = useAppSelector((s: RootState) => s.git.selectedDiffPath);
  const openTabsList = useAppSelector(selectVisibleTabs);
  const gitStatus = useAppSelector((s: RootState) => s.git.gitStatus);
  const gitContextPath = useAppSelector(selectGitContextPath);

  // Effect: Workspace load on mount
  useEffect(() => {
    void dispatch(loadWorkspaceFromCurrentDirectory());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Effect 2: Harness listener start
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

  // Effect 3: File watcher start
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

  // Effect 4: Visibility/focus → workspace refresh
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEpicId, selectedTaskPath, browsedTaskPath, expandedPaths]);

  // Effect 5: Git status auto-load
  useEffect(() => {
    if (!workspace || !gitContextPath) return;
    void dispatch(loadGitStatus(gitContextPath));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, gitContextPath]);

  // Effect 6: Reset isWhatsLeftExpanded on activeTabId change
  useEffect(() => {
    setIsWhatsLeftExpanded(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId]);

  // Effect 7: File search input autofocus
  useEffect(() => {
    if (!isFileSearchVisible) return;
    fileSearchInputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFileSearchVisible]);

  // Effect 8: Diff path sync on activeTab change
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.kind, activeTab?.path, selectedDiffPath, openTabsList, gitStatus]);
}
