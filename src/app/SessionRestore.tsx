import { useCallback } from "react";
import { useAppDispatch, useAppStore } from "../store/hooks";
import {
  useOpenSessionRestore,
  type OpenSessionRestoreOptions,
} from "../features/session-launch/hooks/useOpenSessionRestore";
import { resumeKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";
import { formatError } from "../lib/format";
import { isDoneTask } from "../parsers/status-helpers";

export function SessionRestore() {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const restoreTask = useCallback<OpenSessionRestoreOptions["restoreTask"]>(
    async (entry, sendContinue) => {
      const task = store
        .getState()
        .workspace.summary?.epics.flatMap((epic) => epic.tasks)
        .find((candidate) => candidate.path === entry.taskPath);
      if (!task) return { action: "skip", reason: "task is no longer in the workspace" };
      if (isDoneTask(task)) return { action: "open-history" };
      if (task.kanban?.scheduler?.runId !== entry.runId) {
        return { action: "skip", reason: "task run has changed" };
      }
      try {
        await dispatch(
          resumeKanbanSchedulerDispatcher({ task, restore: { sendContinue } }),
        ).unwrap();
        return { action: "resumed" };
      } catch (error) {
        return {
          action: "skip",
          reason: typeof error === "string" ? error : formatError(error, "resume Kanban task"),
        };
      }
    },
    [dispatch, store],
  );
  useOpenSessionRestore({ restoreTask });
  return null;
}
