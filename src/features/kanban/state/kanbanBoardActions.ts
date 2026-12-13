import type { TaskSummary } from "../../../types";
import type { store } from "../../../store/store";
import { kanbanStartPreferenceCommitted } from "../../../store/slices/uiPrefsSlice";
import type {
  KanbanStartHitlGates,
  KanbanStartNavigationOptions,
  KanbanStartSessionOverrides,
} from "../domain/startIntent";
import { startDialogOpened, startHandedOff, startSettled } from "./kanbanStartDialogSlice";

export type ConfirmedStartDispatcherHandler = (
  task: TaskSummary,
  hitlGates?: KanbanStartHitlGates,
  sessionOverrides?: KanbanStartSessionOverrides,
  navigation?: KanbanStartNavigationOptions,
) => Promise<void>;

export type ResumeDispatcherHandler = (task: TaskSummary) => Promise<void>;

export function createKanbanBoardActions(
  { dispatch, getState }: Pick<typeof store, "dispatch" | "getState">,
  setResumePending: (pending: boolean) => void,
  setDispatcherError: (message: string | null) => void,
) {
  let resuming = false;

  function openStart(workspaceRoot: string | undefined, task: TaskSummary) {
    if (workspaceRoot === undefined || resuming) return;
    setDispatcherError(null);
    dispatch(startDialogOpened({ workspaceRoot, taskPath: task.path }));
  }

  async function start(
    workspaceRoot: string | undefined,
    onStart: ConfirmedStartDispatcherHandler | undefined,
    task: TaskSummary,
    hitlGates?: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
    navigation?: KanbanStartNavigationOptions,
  ) {
    if (workspaceRoot === undefined || !onStart || resuming) return;
    const { pending, target } = getState().kanbanStartDialog;
    if (pending || target?.workspaceRoot !== workspaceRoot || target.taskPath !== task.path) return;
    const stayInKanban = navigation?.stayInKanban === true;
    dispatch(startHandedOff());
    setDispatcherError(null);
    if (workspaceRoot) dispatch(kanbanStartPreferenceCommitted({ workspaceRoot, stayInKanban }));
    try {
      if (stayInKanban) {
        await onStart(task, hitlGates, sessionOverrides, { stayInKanban });
      } else if (sessionOverrides) {
        await onStart(task, hitlGates, sessionOverrides);
      } else {
        await onStart(task, hitlGates);
      }
      dispatch(startSettled(null));
    } catch (error) {
      dispatch(
        startSettled({
          workspaceRoot,
          taskPath: task.path,
          taskId: task.id,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  async function resume(onResume: ResumeDispatcherHandler | undefined, task: TaskSummary) {
    if (!onResume || resuming || getState().kanbanStartDialog.pending) return;
    resuming = true;
    setResumePending(true);
    setDispatcherError(null);
    try {
      await onResume(task);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      resuming = false;
      setResumePending(false);
    }
  }

  return { openStart, start, resume };
}
