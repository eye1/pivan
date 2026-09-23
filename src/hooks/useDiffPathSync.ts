// Sync diff path when a git-diff tab is active.
// Extracted from useAppLifecycle (effect #7).
import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { loadDiff } from "../store/thunks/gitThunks";
import { gitDiffPathSelected, gitDiffNoticeSet } from "../store/slices/gitSlice";
import { selectVisibleTabs } from "../features/editor/state/tabsSelectors";
import type { RootState } from "../store/store";

export function useDiffPathSync() {
  const dispatch = useAppDispatch();
  const activeTab = useAppSelector((s: RootState) => {
    const id = s.tabs.activeTabId;
    return id ? s.tabs.byId[id] : undefined;
  });
  const selectedDiffPath = useAppSelector((s: RootState) => s.git.selectedDiffPath);
  const openTabsList = useAppSelector(selectVisibleTabs);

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
  }, [activeTab?.kind, activeTab?.path, selectedDiffPath, openTabsList, dispatch]);
}
