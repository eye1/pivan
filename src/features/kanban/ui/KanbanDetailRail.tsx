import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { TaskSummary } from "../../../types";
import type { KanbanCard } from "../model/kanbanBoard";
import type { ResumeDispatcherHandler } from "./kanbanBoardUi";
import { CardSignalBadges } from "./KanbanCardSignals";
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
}) {
  const task = card.task;

  return (
    <aside className="kanban-detail-rail" aria-label="Kanban task detail">
      <header className="kanban-detail-header">
        <div className="kanban-detail-title-block">
          <div className="kanban-detail-title-row">
            <div className="section-title no-margin">
              {task.id} — {task.slug}
            </div>
            <CardSignalBadges
              card={card}
              liveCockpitSessionIds={liveCockpitSessionIds}
              localResumeSessionPath={localResumeSessionPath}
              ciMonitorRecord={ciMonitorRecord}
            />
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
      />
    </aside>
  );
}
