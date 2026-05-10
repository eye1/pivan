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
import {
  selectGitStatus, selectSelectedDiffPath,
  selectDiffOriginalContent, selectDiffModifiedContent,
  selectIsLoadingGitStatus, selectIsLoadingDiff, selectDiffNotice,
} from "../store/selectors/gitSelectors";

export function useGitDiff({
  openTabs,
  setWorkspaceError,
}: {
  openTabs: OpenTab[];
  setWorkspaceError: (message: string | null) => void;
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
      setWorkspaceError(null);
    } catch (error) {
      dispatch(gitStatusLoadFailed());
      setWorkspaceError(`Failed to inspect git changes: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [dispatch, setWorkspaceError]);

  const loadDiff = useCallback(async (path: string) => {
    dispatch(gitDiffLoadStarted(path));
    try {
      const openProjectTab = openTabs.find((tab) => tab.path === path && tab.kind === "project-file");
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
        // Use diffLoadFailed for the notice path
        dispatch(gitDiffLoadFailed(notices.join(" ")));
      }
      setWorkspaceError(null);
    } catch (error) {
      dispatch(gitDiffLoadFailed(`Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`));
      setWorkspaceError(`Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [dispatch, openTabs, setWorkspaceError]);

  return {
    gitStatus, selectedDiffPath,
    setSelectedDiffPath: (p: string | null) => dispatch(gitDiffPathSelected(p)),
    diffOriginalContent, diffModifiedContent,
    isLoadingGitStatus, isLoadingDiff,
    diffNotice, setDiffNotice: (n: string | null) => dispatch(gitDiffNoticeSet(n)),
    loadGitStatus, loadDiff,
  };
}
