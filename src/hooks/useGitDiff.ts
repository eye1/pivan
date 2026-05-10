import { useCallback } from "react";
import type { OpenTab } from "../types";
import { listGitChanges, readGitHeadFile } from "../services/git";
import { readWorkspaceFile } from "../services/workspace";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  gitLoadStarted, gitStatusLoaded, gitStatusLoadFailed,
  gitDiffLoadStarted, gitDiffLoaded, gitDiffLoadFailed,
  gitDiffPathSelected, gitDiffNoticeSet,
} from "../store/slices/gitSlice";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import {
  selectGitStatus, selectSelectedDiffPath,
  selectDiffOriginalContent, selectDiffModifiedContent,
  selectIsLoadingGitStatus, selectIsLoadingDiff, selectDiffNotice,
} from "../store/selectors/gitSelectors";

// ---------------------------------------------------------------------------
// useGitDiff — thin Redux facade. No setter parameters. No setState adapters.
// ---------------------------------------------------------------------------

export function useGitDiff({
  openTabs,
}: {
  openTabs: OpenTab[];
}) {
  const dispatch = useAppDispatch();
  const gitStatus = useAppSelector(selectGitStatus);
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const diffOriginalContent = useAppSelector(selectDiffOriginalContent);
  const diffModifiedContent = useAppSelector(selectDiffModifiedContent);
  const isLoadingGitStatus = useAppSelector(selectIsLoadingGitStatus);
  const isLoadingDiff = useAppSelector(selectIsLoadingDiff);
  const diffNotice = useAppSelector(selectDiffNotice);

  const loadGitStatus = useCallback(async (path: string) => {
    dispatch(gitLoadStarted());
    try {
      const nextStatus = await listGitChanges(path);
      dispatch(gitStatusLoaded(nextStatus));
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      dispatch(gitStatusLoadFailed());
      dispatch(workspaceErrorSet(
        `Failed to inspect git changes: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  }, [dispatch]);

  const loadDiff = useCallback(async (path: string) => {
    dispatch(gitDiffLoadStarted(path));
    try {
      const openProjectTab = openTabs.find(
        (tab) => tab.path === path && tab.kind === "project-file",
      );
      const isDirty = openProjectTab?.isDirty ?? false;

      const [headResult, workingResult] = await Promise.allSettled([
        readGitHeadFile(path),
        readWorkspaceFile(path),
      ]);

      const original = headResult.status === "fulfilled" ? (headResult.value ?? "") : "";
      const modified = workingResult.status === "fulfilled"
        ? workingResult.value
        : (openProjectTab?.savedContent ?? "");

      const notices: string[] = [];
      if (isDirty) notices.push("Unsaved editor changes are not included in this diff yet.");
      if (headResult.status === "fulfilled" && headResult.value === null) notices.push("New file — no HEAD version yet.");
      if (workingResult.status === "rejected") notices.push("File missing in working tree — showing deletion against HEAD.");

      dispatch(gitDiffLoaded({ path, original, modified }));
      if (notices.length > 0) {
        dispatch(gitDiffLoadFailed(notices.join(" ")));
      }
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      dispatch(gitDiffLoadFailed(
        `Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`,
      ));
      dispatch(workspaceErrorSet(
        `Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  }, [dispatch, openTabs]);

  return {
    gitStatus,
    selectedDiffPath,
    setSelectedDiffPath: (p: string | null) => dispatch(gitDiffPathSelected(p)),
    diffOriginalContent,
    diffModifiedContent,
    isLoadingGitStatus,
    isLoadingDiff,
    diffNotice,
    setDiffNotice: (n: string | null) => dispatch(gitDiffNoticeSet(n)),
    loadGitStatus,
    loadDiff,
  };
}
