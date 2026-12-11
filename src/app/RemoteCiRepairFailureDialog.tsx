import { ErrorDetailsDialog } from "../components/ErrorDetailsDialog";
import { backgroundTaskJobActions } from "../features/kanban/state/backgroundTaskJobsSlice";
import { useAppDispatch, useAppSelector } from "../store/hooks";

export function RemoteCiRepairFailureDialog() {
  const dispatch = useAppDispatch();
  const failure = useAppSelector((state) => {
    if (state.kanbanStartDialog.failure) return null;
    const repairFailure = state.backgroundTaskJobs.repairFailure;
    return repairFailure?.workspaceRoot === state.workspace.summary?.root ? repairFailure : null;
  });
  if (!failure) return null;
  return (
    <ErrorDetailsDialog
      title={failure.title}
      message={failure.message}
      onClose={() => dispatch(backgroundTaskJobActions.repairFailureDismissed())}
    />
  );
}
