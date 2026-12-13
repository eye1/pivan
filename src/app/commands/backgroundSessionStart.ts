import { backgroundTaskJobActions } from "../../features/kanban/state/backgroundTaskJobsSlice";
import type { AppDispatch } from "../../store/store";

export function startBackgroundSessionJob(
  dispatch: AppDispatch,
  id: string,
  workspaceRoot: string,
  label: string,
): () => void {
  dispatch(
    backgroundTaskJobActions.added({
      id,
      workspaceRoot,
      kind: "start",
      label,
      startedAt: Date.now(),
    }),
  );
  let pending = true;
  return () => {
    if (!pending) return;
    pending = false;
    dispatch(backgroundTaskJobActions.removed(id));
  };
}
