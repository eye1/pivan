import { useCallback, useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { gitDetailsMounted, gitDetailsUnmounted } from "../store/slices/gitSlice";
import { loadAllGitStatus } from "../store/thunks/gitThunks";

/** Both Details surfaces share scan ownership, freshness and uncertainty. */
export function useTaskGitInventory(taskPath: string, repositoryKey: string) {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  const inventory = useAppSelector((state) => state.git.inventory);

  useEffect(() => {
    dispatch(gitDetailsMounted());
    return () => {
      dispatch(gitDetailsUnmounted());
    };
  }, [dispatch]);

  useEffect(() => {
    if (!workspaceRoot) return;
    const refresh = () => {
      void dispatch(loadAllGitStatus({ background: true, throttle: true }));
    };
    void dispatch(loadAllGitStatus({ background: true }));
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [dispatch, workspaceRoot, taskPath, repositoryKey]);

  const refresh = useCallback(() => {
    if (workspaceRoot) void dispatch(loadAllGitStatus({ background: true }));
  }, [dispatch, workspaceRoot]);
  return { inventory, refresh };
}
