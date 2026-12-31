import type { ReactNode } from "react";
import { isProposedTask } from "../../../shared/taskCreation";
import type { TaskSummary } from "../../../types";
import type { KanbanCard } from "../model/kanbanBoard";
import type { KanbanSessionTraceability } from "../model/kanbanScheduler";
import type { projectTaskDetails } from "../model/taskDetailPresentation";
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
}: {
  card: KanbanCard;
  brief: ReturnType<typeof projectTaskDetails>["brief"];
}) {
  return (
    <section className="kanban-detail-section kanban-task-brief" aria-label="Task brief">
      <DetailField label="Task brief" className="kanban-detail-next-action kanban-detail-value">
        {brief.text}
      </DetailField>
      {isProposedTask(card.task) ? (
        <p role="note">
          Historical proposed ticket: it cannot be started. New work uses ordinary task creation.
        </p>
      ) : null}
      <DetailBoxGroup label="Task summary fields" className="kanban-detail-summary-group">
        {brief.fields.map(({ label, value, warning, classification }) => (
          <DetailField
            key={label}
            label={label}
            className={
              classification
                ? "kanban-detail-classification-field"
                : label === "Friction"
                  ? "kanban-detail-friction-field"
                  : undefined
            }
          >
            {warning && (
              <span className="kanban-task-indicator-warning" aria-hidden="true">
                !
              </span>
            )}
            {value}
          </DetailField>
        ))}
      </DetailBoxGroup>
    </section>
  );
}

type GeneralFields = ReturnType<typeof projectTaskDetails>["general"];

function TaskExecutionFields({
  general,
  resumeSession,
}: {
  general: GeneralFields;
  resumeSession?: ReactNode;
}) {
  return (
    <>
      {general.lastOutcome || general.aiSession ? (
        <dl className="kanban-detail-grid kanban-detail-metadata-grid">
          {general.lastOutcome ? (
            <DetailField label="Last outcome" className="kanban-detail-field-wide">
              {general.lastOutcome}
            </DetailField>
          ) : null}
          {general.aiSession ? (
            <DetailField label="AI session" className="kanban-detail-field-wide">
              <span className="kanban-ai-session-value">
                {general.aiSession.value ? <span>{general.aiSession.value}</span> : null}
                {resumeSession}
              </span>
            </DetailField>
          ) : null}
        </dl>
      ) : null}
      {general.runFields.length > 0 ? (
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
      ) : null}
    </>
  );
}

export function TaskGeneralInfoSection({
  task,
  general,
  resumeSession,
  traceability,
  blockerItems,
  canResumeTask,
  onResumeDispatcher,
  dispatcherError,
}: {
  task: TaskSummary;
  general: GeneralFields;
  resumeSession?: ReactNode;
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
      <TaskExecutionFields general={general} resumeSession={resumeSession} />
      {blockerItems.length > 0 ? (
        <ul
          className="kanban-detail-list kanban-detail-bullet-list compact warning"
          aria-label="Current blockers and gates"
        >
          {blockerItems.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}
      {general.observations.length > 0 ? (
        <div>
          <p>
            Engineering observations constrain their delivery actions, not authorized analysis or
            repair.
          </p>
          <ul
            className="kanban-detail-list kanban-detail-bullet-list compact"
            aria-label="Engineering observations"
          >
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
