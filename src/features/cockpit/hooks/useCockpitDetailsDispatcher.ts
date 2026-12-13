import { useState } from "react";
import { useAppDispatch } from "../../../store/hooks";
import type { TaskSummary } from "../../../types";
import { resumeKanbanSchedulerDispatcher } from "../../kanban/state/kanbanThunks";

export function useCockpitDetailsDispatcher() {
  const dispatch = useAppDispatch();
  const [dispatcherSaving, setDispatcherSaving] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);

  async function resumeDetailsDispatcher(task: TaskSummary) {
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await dispatch(resumeKanbanSchedulerDispatcher({ task })).unwrap();
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  return { dispatcherSaving, dispatcherError, resumeDetailsDispatcher };
}
