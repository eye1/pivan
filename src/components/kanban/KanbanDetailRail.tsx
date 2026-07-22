import type {
  CiMonitorRecord,
  KanbanRemoteCiRequest,
  MultiRepoGitStatus,
  TaskSummary,
} from "../../types";
import type { KanbanCard } from "../../lib/kanbanBoard";
import type { ResumeDispatcherHandler, StartDispatcherHandler } from "./kanbanBoardUi";
import { KanbanTaskDetailContent } from "./KanbanTaskDetailContent";

export function KanbanDetailRail({
  card,
  onClose,
  onOpenArtifact,
  onShowTransition,
  onStartDispatcher,
  onResumeDispatcher,
  dispatcherSaving,
  dispatcherError,
  allReposGitStatus,
  liveCockpitSessionIds,
  localResumeSessionPath,
  ciMonitorRecord,
  onRemoteCiRepair,
}: {
  card: KanbanCard;
  onClose: () => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onShowTransition: (card: KanbanCard) => void;
  onStartDispatcher?: StartDispatcherHandler;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherSaving: boolean;
  dispatcherError: string | null;
  allReposGitStatus?: MultiRepoGitStatus | null;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
  onRemoteCiRepair?: (task: TaskSummary, request: KanbanRemoteCiRequest) => void;
}) {
  const task = card.task;

  return (
    <aside className="kanban-detail-rail" aria-label="Kanban task detail">
      <header className="kanban-detail-header">
        <div>
          <div className="section-title no-margin">
            {task.id} — {task.slug}
          </div>
          <p>
            Task-first details from checklist, kanban.json, branch state, and live session data.
          </p>
        </div>
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={onClose}
          aria-label="Close Kanban detail"
        >
          Close
        </button>
      </header>

      <KanbanTaskDetailContent
        card={card}
        onOpenArtifact={onOpenArtifact}
        onShowTransition={onShowTransition}
        onStartDispatcher={onStartDispatcher}
        onResumeDispatcher={onResumeDispatcher}
        dispatcherSaving={dispatcherSaving}
        dispatcherError={dispatcherError}
        allReposGitStatus={allReposGitStatus}
        liveCockpitSessionIds={liveCockpitSessionIds}
        localResumeSessionPath={localResumeSessionPath}
        ciMonitorRecord={ciMonitorRecord}
        onRemoteCiRepair={onRemoteCiRepair}
      />
    </aside>
  );
}
