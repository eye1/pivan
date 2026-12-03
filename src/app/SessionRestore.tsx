import { useCallback } from "react";
import { useAppDispatch, useAppStore } from "../store/hooks";
import { useOpenSessionRestore } from "../features/session-launch/hooks/useOpenSessionRestore";
import { resumeKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";
import { formatError } from "../lib/format";

export function SessionRestore() {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const restoreTask = useCallback(
    async (entry: { taskPath: string; runId: string }, sendContinue: boolean) => {
      const task = store
        .getState()
        .workspace.summary?.epics.flatMap((epic) => epic.tasks)
        .find((candidate) => candidate.path === entry.taskPath);
      if (!task) return "task is no longer in the workspace";
      if (task.kanban?.scheduler?.runId !== entry.runId) return "task run has changed";
      try {
        await dispatch(
          resumeKanbanSchedulerDispatcher({ task, restore: { sendContinue } }),
        ).unwrap();
        return null;
      } catch (error) {
        return typeof error === "string" ? error : formatError(error, "resume Kanban task");
      }
    },
    [dispatch, store],
  );
  useOpenSessionRestore({ restoreTask });
  return null;
}
