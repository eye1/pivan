import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { TaskSummary } from "../../../types";
import type { KanbanRemoteCiRequest } from "../../../shared/kanban";
import type { KanbanCard } from "../model/kanbanBoard";
import type { ResumeDispatcherHandler } from "./kanbanBoardUi";
import { KanbanTaskDetailContent } from "./KanbanTaskDetailContent";

export function KanbanDetailRail({
  card,
  onClose,
  onOpenArtifact,
  onResumeDispatcher,
  dispatcherSaving,
  dispatcherError,
  liveCockpitSessionIds,
  localResumeSessionPath,
  ciMonitorRecord,
  onRemoteCiRepair,
  onProposedTaskApproval,
}: {
  card: KanbanCard;
  onClose: () => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherSaving: boolean;
  dispatcherError: string | null;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
  onRemoteCiRepair?: (task: TaskSummary, request: KanbanRemoteCiRequest) => void;
  onProposedTaskApproval?: (task: TaskSummary) => void;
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
        onResumeDispatcher={onResumeDispatcher}
        dispatcherSaving={dispatcherSaving}
        dispatcherError={dispatcherError}
        liveCockpitSessionIds={liveCockpitSessionIds}
        localResumeSessionPath={localResumeSessionPath}
        ciMonitorRecord={ciMonitorRecord}
        onRemoteCiRepair={onRemoteCiRepair}
        onProposedTaskApproval={onProposedTaskApproval}
      />
    </aside>
  );
}
