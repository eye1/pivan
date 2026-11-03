import { useEffect, useRef } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../store/store";
import { scanCurrentWorkspace } from "../services/workspace";
import { createRemoteCiRepair, type RemoteCiRepairHandler } from "../services/remoteCiRepair";
import { useAppDispatch, useAppSelector } from "../store/hooks";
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

// Cross-feature user-intent composition stays outside the Kanban feature.
export function EditorKanbanBoard({
  hideBoard,
  onFilterToolbarStateChange,
  onReviewProposal,
  openProposalReviewTaskPaths,
}: {
  hideBoard: () => void;
  onFilterToolbarStateChange: (state: KanbanFilterToolbarState | null) => void;
  onReviewProposal: (task: TaskSummary) => Promise<void>;
  openProposalReviewTaskPaths?: ReadonlySet<string>;
}) {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state) => state.workspace.summary);
  const store = useStore<RootState>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const repairDispatcher: RemoteCiRepairHandler = async (original, request, selection, action) => {
    const root = store.getState().workspace.summary?.root;
    if (!root || !original.path.startsWith(`${root}/epics/`))
      throw new Error("Repair workspace changed.");
    const result = await createRemoteCiRepair(original.path, request.requestId, selection, action);
    if (result.start.state !== "authorized") return result;
    // Native has consumed exactly this explicit gesture. No replay after disposal,
    // workspace replacement, pending publication or uncertain ordinary Start.
    try {
      const fresh = await scanCurrentWorkspace();
      if (
        !mounted.current ||
        fresh.root !== root ||
        store.getState().workspace.summary?.root !== root
      ) {
        return {
          ...result,
          start: {
            state: "refused",
            message:
              "Created task retained; view/workspace changed before normal Start. Inspect Kanban before starting.",
          },
        };
      }
      const repair = fresh.epics
        .flatMap((epic) => epic.tasks)
        .find((task) => task.path === result.taskPath);
      if (!repair)
        throw new Error(
          "Published repair task is not visible; inspect its retained publication identity.",
        );
      await dispatch(
        startKanbanSchedulerDispatcher({
          task: repair,
          hitlGates: repair.kanban?.hitlGates ?? undefined,
          repairStartKey: result.key,
          navigation: { stayInKanban: true },
        }),
      ).unwrap();
      return {
        ...result,
        start: {
          state: "confirmed",
          message:
            "Normal Start confirmed. Open this repair task's linked AI Session; original lifecycle/history unchanged.",
        },
      };
    } catch (cause) {
      return {
        ...result,
        start: {
          state: "uncertain",
          message: `Created task retained. Normal Start did not confirm: ${String(cause)} Inspect its exact scheduler/session and use Resume; never blindly retry.`,
        },
      };
    }
  };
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
    hitlGates: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
    navigation?: KanbanStartNavigationOptions,
  ) {
    await dispatch(
      startKanbanSchedulerDispatcher({ task, hitlGates, sessionOverrides, navigation }),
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
      onRemoteCiRepair={repairDispatcher}
      onReviewProposal={onReviewProposal}
      openProposalReviewTaskPaths={openProposalReviewTaskPaths}
      onFilterToolbarStateChange={onFilterToolbarStateChange}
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
