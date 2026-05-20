// Auto-load git status on first workspace arrival.
// Extracted from useAppLifecycle (effect #5).
import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { loadAllGitStatus } from "../store/thunks/gitThunks";
import { selectAllReposGitStatus } from "../store/selectors/gitSelectors";
import type { RootState } from "../store/store";

export function useGitAutoLoad() {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const allReposGitStatus = useAppSelector(selectAllReposGitStatus);

  useEffect(() => {
    if (!workspace || allReposGitStatus !== null) return;
    void dispatch(loadAllGitStatus());
  }, [workspace, allReposGitStatus, dispatch]);
}
