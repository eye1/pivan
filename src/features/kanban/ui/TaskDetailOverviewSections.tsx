import type { ReactNode } from "react";
import type { KanbanMetadata } from "../../../shared/kanban";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import { isProposedTask } from "../../../shared/taskCreation";
import type { TaskSummary } from "../../../types";
import type { KanbanCard } from "../model/kanbanBoard";
import type { KanbanSessionTraceability } from "../model/kanbanScheduler";
import type { projectTaskDetails } from "../model/taskDetailPresentation";
import { CardSignalBadges } from "./KanbanCardView";
import { AiSessionResume } from "./KanbanAiSessionField";
import { DetailBoxGroup } from "./DetailBoxGroup";
import type { ResumeDispatcherHandler } from "./kanbanBoardUi";

function DetailField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={["kanban-detail-field", className].filter(Boolean).join(" ")}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function TaskBriefSection({
  card,
  brief,
  liveCockpitSessionIds,
  localResumeSessionPath,
  ciMonitorRecord,
}: {
  card: KanbanCard;
  brief: ReturnType<typeof projectTaskDetails>["brief"];
  liveCockpitSessionIds?: number[];
  localResumeSessionPath: string | null;
  ciMonitorRecord?: CiMonitorRecord;
}) {
  return (
    <section className="kanban-detail-section kanban-task-brief">
      <h3>Task brief</h3>
      <p className="kanban-detail-lede">{brief.text}</p>
      {isProposedTask(card.task) ? (
        <p role="note">
          Historical proposed ticket: it cannot be started. New work uses ordinary task creation.
        </p>
      ) : null}
      <div className="kanban-card-overlays">
        <CardSignalBadges
          card={card}
          liveCockpitSessionIds={liveCockpitSessionIds}
          localResumeSessionPath={localResumeSessionPath}
          ciMonitorRecord={ciMonitorRecord}
        />
      </div>
      <DetailBoxGroup
        label="Task summary fields"
        className={
          brief.classified
            ? "kanban-detail-summary-group kanban-detail-summary-classified"
            : "kanban-detail-summary-group"
        }
      >
        {brief.fields.map(({ label, value }) => (
          <DetailField
            key={label}
            label={label}
            className={
              label === brief.secondRowStart
                ? "kanban-detail-summary-second-row-start"
                : label === "Execution model"
                  ? "kanban-detail-summary-execution-model"
                  : undefined
            }
          >
            {value}
          </DetailField>
        ))}
      </DetailBoxGroup>
    </section>
  );
}

export function TaskGeneralInfoSection({
  task,
  general,
  scheduler,
  traceability,
  blockerItems,
  canResumeTask,
  onResumeDispatcher,
  dispatcherError,
}: {
  task: TaskSummary;
  general: ReturnType<typeof projectTaskDetails>["general"];
  scheduler: KanbanMetadata["scheduler"];
  traceability: KanbanSessionTraceability;
  blockerItems: string[];
  canResumeTask: boolean;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherError: string | null;
}) {
  return (
    <section className="kanban-detail-section kanban-detail-general-info">
      <h3>General info</h3>
      <DetailField label="Next action" className="kanban-detail-next-action kanban-detail-value">
        {general.nextAction}
      </DetailField>
      <dl className="kanban-detail-grid kanban-detail-metadata-grid">
        <DetailField label="Last outcome" className="kanban-detail-field-wide">
          {general.lastOutcome}
        </DetailField>
        <DetailField label="AI session" className="kanban-detail-field-wide">
          <span className="kanban-ai-session-value">
            <span>{general.aiSession}</span>
            <AiSessionResume
              sessionPath={scheduler?.piSessionPath}
              sessionName={scheduler?.piSessionName}
              reasonId={`kanban-ai-session-resume-reason-${task.id}`}
            />
          </span>
        </DetailField>
      </dl>
      <DetailBoxGroup label="Run and version fields" className="kanban-detail-compact-group">
        {general.runFields.map(({ label, value }) => (
          <DetailField
            key={label}
            label={label}
            className={label === "Run ID" ? "kanban-detail-field-noisy" : undefined}
          >
            {value}
          </DetailField>
        ))}
      </DetailBoxGroup>
      {blockerItems.length > 0 ? (
        <ul className="kanban-detail-list compact warning" aria-label="Current blockers and gates">
          {blockerItems.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : (
        <p className="kanban-branch-muted">No explicit blocker or operator gate is recorded.</p>
      )}
      {general.observations.length > 0 ? (
        <div>
          <p>
            Engineering observations constrain their delivery actions, not authorized analysis or
            repair.
          </p>
          <ul className="kanban-detail-list compact" aria-label="Engineering observations">
            {general.observations.map(({ key, text }) => (
              <li key={key}>{text}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {canResumeTask ? (
        <div className="kanban-detail-actions">
          <button
            type="button"
            className="secondary-button compact-button active-toggle"
            title={traceability.reason ?? "Start a replacement Pi RPC session for this run."}
            onClick={() => void onResumeDispatcher?.(task)}
          >
            Resume task run
          </button>
        </div>
      ) : null}
      {dispatcherError ? <p className="kanban-error-text">{dispatcherError}</p> : null}
    </section>
  );
}
