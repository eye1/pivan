import { useCallback, useState } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import {
  useOpenSessionRestore,
  type OpenSessionRestoreOptions,
} from "../features/session-launch/hooks/useOpenSessionRestore";
import { useDutyLaunches } from "../features/session-launch/hooks/useDutyLaunches";
import { resumeKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";
import { formatError } from "../lib/format";
import { isDoneTask } from "../parsers/status-helpers";

export function SessionRestore({ dutyLaunches }: { dutyLaunches: boolean }) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const [settledRoot, setSettledRoot] = useState<string | null>(null);
  const restoreTask = useCallback<OpenSessionRestoreOptions["restoreTask"]>(
    async (entry, sendContinue) => {
      const task = store
        .getState()
        .workspace.summary?.epics.flatMap((epic) => epic.tasks)
        .find((candidate) => candidate.path === entry.taskPath);
      if (!task) return { action: "skip", reason: "task is no longer in the workspace" };
      if (isDoneTask(task) || task.kanban?.scheduler?.runId !== entry.runId) {
        return { action: "open-history" };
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
  useOpenSessionRestore({ restoreTask, onSettled: setSettledRoot });
  useDutyLaunches(dutyLaunches && workspaceRoot !== null && settledRoot === workspaceRoot);
  return null;
}
