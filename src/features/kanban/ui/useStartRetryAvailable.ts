import { canShowKanbanCardStart } from "../model/kanbanCardEligibility";
import { useEffect, useState } from "react";
import { scanCurrentWorkspace } from "../../../services/workspace";
import { piRpcResolveSessionPath } from "../../../services/piRpc";
import { useAppSelector } from "../../../store/hooks";
import { selectActivePiRpcCockpitSessionIds } from "../../../store/selectors/harnessSelectors";
import type { TaskSummary, WorkspaceSummary } from "../../../types";
import { deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import type { KanbanStartFailure } from "../state/kanbanStartDialogSlice";
import { selectKanbanSessionPaths } from "../state/kanbanSessionSelectors";

function findTask(summary: WorkspaceSummary | null, target: KanbanStartFailure) {
  if (!target.workspaceRoot || summary?.root !== target.workspaceRoot) return null;
  for (const epic of summary.epics) {
    const task = epic.tasks.find((candidate) => candidate.path === target.taskPath);
    if (task) return task;
  }
  return null;
}

async function checkFreshTask(target: KanbanStartFailure) {
  const task = findTask(await scanCurrentWorkspace([target.taskPath]), target);
  if (!task) return null;
  const trace = deriveKanbanSessionTraceability(task, [], { localSessionPath: "candidate" });
  const path =
    trace.resumeAvailable && trace.piSessionPath
      ? await piRpcResolveSessionPath(trace.piSessionPath)
      : null;
  return { task, path };
}

type RetryCheck = {
  failure: KanbanStartFailure;
  workspace: WorkspaceSummary;
  task: TaskSummary;
  path: string | null;
};

export function useStartRetryAvailable(failure: KanbanStartFailure | null): boolean {
  const workspace = useAppSelector((state) => state.workspace.summary);
  const active = useAppSelector(selectActivePiRpcCockpitSessionIds);
  const rpcIds = useAppSelector((state) => state.harness.piRpcSessionIdByCockpitId);
  const sessionPaths = useAppSelector(selectKanbanSessionPaths);
  const pending = useAppSelector((state) => state.kanbanStartDialog.pending);
  const [checked, setChecked] = useState<RetryCheck | null>(null);

  const current = failure ? findTask(workspace, failure) : null;
  useEffect(() => {
    if (!failure || !workspace || !current) return;
    let stale = false;
    void checkFreshTask(failure).then(
      (result) => {
        if (!stale) setChecked(result ? { ...result, failure, workspace } : null);
      },
      () => {
        if (!stale) setChecked(null);
      },
    );
    return () => {
      stale = true;
    };
  }, [failure, workspace, current]);

  if (
    pending ||
    !current ||
    !checked ||
    checked.failure !== failure ||
    checked.workspace !== workspace
  )
    return false;
  const eligible = (task: TaskSummary) =>
    canShowKanbanCardStart(
      task,
      deriveKanbanSessionTraceability(
        task,
        active,
        { localSessionPath: checked.path },
        rpcIds,
        sessionPaths,
      ),
    );
  return eligible(checked.task) && eligible(current);
}
