import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import { ErrorDetailsDialog } from "../components/ErrorDetailsDialog";
import {
  startDialogOpened,
  startFailureDismissed,
} from "../features/kanban/state/kanbanStartDialogSlice";
import { useStartRetryAvailable } from "../features/kanban/ui/useStartRetryAvailable";
import { openTaskArtifactForTask } from "../features/editor/commands";
import { userTabActivated } from "../features/editor/state/tabsSlice";
import { userCockpitShown } from "../store/slices/uiPrefsSlice";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import { openTaskByPath } from "../features/workspace/state/selectionThunks";
import { selectHighlightedTaskPath } from "../features/workspace/state/selectionSelectors";
import { selectActivePiRpcCockpitSessionIds } from "../store/selectors/harnessSelectors";
import { selectCiMonitorRecordsByTaskPath } from "../features/monitoring/state/ciMonitorSelectors";
import {
  resumeKanbanSchedulerDispatcher,
  startKanbanSchedulerDispatcher,
} from "../features/kanban/state/kanbanThunks";
import {
  KanbanBoardPane,
  type KanbanFilterToolbarState,
} from "../features/kanban/ui/KanbanBoardPane";
import type {
  KanbanStartHitlGates,
  KanbanStartSessionOverrides,
  KanbanStartNavigationOptions,
} from "../features/kanban/domain/startIntent";
import type { TaskSummary } from "../types";

export function EditorKanbanBoard({
  hideBoard,
  onFilterToolbarStateChange,
}: {
  hideBoard: () => void;
  onFilterToolbarStateChange: (state: KanbanFilterToolbarState | null) => void;
}) {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state) => state.workspace.summary);
  const selectedTaskPath = useAppSelector(selectHighlightedTaskPath);
  const liveCockpitSessionIds = useAppSelector(selectActivePiRpcCockpitSessionIds);
  const ciMonitorRecordsByTaskPath = useAppSelector(selectCiMonitorRecordsByTaskPath);

  function openTask(task: TaskSummary) {
    void dispatch(openTaskByPath({ taskPath: task.path }));
    dispatch(userCockpitShown());
    dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
    hideBoard();
  }

  function openArtifact(task: TaskSummary, fileName: string) {
    hideBoard();
    void dispatch(openTaskArtifactForTask({ task, fileName }));
  }

  async function startDispatcher(
    task: TaskSummary,
    hitlGates?: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
    navigation?: KanbanStartNavigationOptions,
  ) {
    await dispatch(
      startKanbanSchedulerDispatcher({
        task,
        hitlGates,
        sessionOverrides,
        navigation,
        origin: "start-dialog",
      }),
    ).unwrap();
  }

  async function resumeDispatcher(task: TaskSummary) {
    await dispatch(resumeKanbanSchedulerDispatcher({ task })).unwrap();
  }

  return (
    <KanbanBoardPane
      workspace={workspace}
      selectedTaskPath={selectedTaskPath}
      onOpenTask={openTask}
      onOpenArtifact={openArtifact}
      onStartDispatcher={startDispatcher}
      onResumeDispatcher={resumeDispatcher}
      liveCockpitSessionIds={liveCockpitSessionIds}
      ciMonitorRecordsByTaskPath={ciMonitorRecordsByTaskPath}
      onFilterToolbarStateChange={onFilterToolbarStateChange}
    />
  );
}

export function EditorKanbanStartFailure({ openBoard }: { openBoard: () => void }) {
  const store = useAppStore();
  const dispatch = useAppDispatch();
  const failure = useAppSelector((state) => state.kanbanStartDialog.failure);
  const workspace = useAppSelector((state) => state.workspace.summary);
  const canRetry = useStartRetryAvailable(failure);

  if (!failure) return null;

  function close() {
    dispatch(startFailureDismissed());
  }

  function reopen() {
    const state = store.getState();
    if (
      !failure ||
      !canRetry ||
      state.workspace.summary !== workspace ||
      state.kanbanStartDialog.failure !== failure ||
      state.kanbanStartDialog.pending
    )
      return;
    openBoard();
    dispatch(
      startDialogOpened({ workspaceRoot: failure.workspaceRoot, taskPath: failure.taskPath }),
    );
    close();
  }

  return (
    <ErrorDetailsDialog
      title={`Could not start ${failure.taskId}`}
      message={failure.message}
      onClose={close}
      action={canRetry ? { label: "Open Start again", onClick: reopen } : undefined}
    />
  );
}

export function EditorKanbanToolbar({
  filterToolbar,
  velocityOpen,
  onOpenVelocity,
}: {
  filterToolbar: KanbanFilterToolbarState | null;
  velocityOpen: boolean;
  onOpenVelocity: () => void;
}) {
  return (
    <>
      <button
        type="button"
        className={`editor-action-btn${filterToolbar && !filterToolbar.filtersCollapsed ? " active" : ""}`}
        onClick={() => filterToolbar?.toggleFilters()}
        title="Filters"
        aria-label="Filters"
        aria-expanded={filterToolbar ? !filterToolbar.filtersCollapsed : false}
        aria-controls="kanban-filter-panel"
      >
        <svg
          viewBox="0 0 16 16"
          width="14"
          height="14"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2.5 3.5h11" />
          <path d="M5.5 7.5h5" />
          <path d="M7.3 11.5h1.4" />
        </svg>
      </button>
      <button
        type="button"
        className={`editor-action-btn${velocityOpen ? " active" : ""}`}
        onClick={onOpenVelocity}
        title="Velocity"
        aria-label="Velocity"
        aria-pressed={velocityOpen}
      >
        <svg
          viewBox="0 0 16 16"
          width="14"
          height="14"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2.5 13.5h11" />
          <path d="M4 11V7.5" />
          <path d="M8 11V4.5" />
          <path d="M12 11V6" />
          <path d="M3 7.5h2" />
          <path d="M7 4.5h2" />
          <path d="M11 6h2" />
        </svg>
      </button>
    </>
  );
}
