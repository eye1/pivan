import { useCallback } from "react";
import type { OpenTab } from "../types";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  gitDiffPathSelected, gitDiffNoticeSet,
} from "../store/slices/gitSlice";
import {
  selectGitStatus, selectSelectedDiffPath,
  selectDiffOriginalContent, selectDiffModifiedContent,
  selectIsLoadingGitStatus, selectIsLoadingDiff, selectDiffNotice,
} from "../store/selectors/gitSelectors";
import { loadGitStatus, loadDiff } from "../store/thunks/gitThunks";

// ---------------------------------------------------------------------------
// useGitDiff — thin Redux selector facade.
// IO lives in gitThunks.ts. No invoke() calls.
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

  const loadStatus = useCallback(async (path: string) => {
    await dispatch(loadGitStatus(path)).unwrap().catch(() => {});
  }, [dispatch]);

  const loadFileDiff = useCallback(async (path: string) => {
    await dispatch(loadDiff({ path, openTabs })).unwrap().catch(() => {});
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
    loadGitStatus: loadStatus,
    loadDiff: loadFileDiff,
  };
}
