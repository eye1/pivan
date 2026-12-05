import type { ReactNode } from "react";
import type { KanbanMetadata } from "../../../shared/kanban";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import { isProposedTask } from "../../../shared/taskCreation";
import type { TaskSummary } from "../../../types";
import { deriveTaskBrief, getKanbanGuardrailStatus, type KanbanCard } from "../model/kanbanBoard";
import {
  formatSchedulerSessionCost,
  type KanbanSessionTraceability,
} from "../model/kanbanScheduler";
import {
  deriveTaskExecutionTimeDurationMs,
  formatTaskDetailsExecutionTime,
} from "../model/kanbanVelocity";
import { formatTaskModel } from "../model/modelIdentity";
import { CardSignalBadges } from "./KanbanCardView";
import { AiSessionResume } from "./KanbanAiSessionField";
import { DetailBoxGroup } from "./DetailBoxGroup";
import { currentLaneLabel, metadataText, type ResumeDispatcherHandler } from "./kanbanBoardUi";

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
  scheduler,
  liveCockpitSessionIds,
  localResumeSessionPath,
  ciMonitorRecord,
}: {
  card: KanbanCard;
  scheduler: KanbanMetadata["scheduler"];
  liveCockpitSessionIds?: number[];
  localResumeSessionPath: string | null;
  ciMonitorRecord?: CiMonitorRecord;
}) {
  const { task, metadata } = card;
  const classification = metadata?.classification;
  return (
    <section className="kanban-detail-section kanban-task-brief">
      <h3>Task brief</h3>
      <p className="kanban-detail-lede">{deriveTaskBrief(task, metadata)}</p>
      {isProposedTask(task) ? (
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
          classification
            ? "kanban-detail-summary-group kanban-detail-summary-classified"
            : "kanban-detail-summary-group"
        }
      >
        <DetailField label="Status">{metadataText(task.statusText, "unknown")}</DetailField>
        <DetailField label="Progress">{task.progressPercent ?? 0}%</DetailField>
        <DetailField label="Lane">{currentLaneLabel(card)}</DetailField>
        <DetailField label="Planning cost">
          {formatSchedulerSessionCost(metadata?.planningSessionCostUsd)}
        </DetailField>
        <DetailField
          label="Impl. Cost"
          className={classification ? undefined : "kanban-detail-summary-second-row-start"}
        >
          {formatSchedulerSessionCost(scheduler?.sessionCostUsd)}
        </DetailField>
        <DetailField
          label="Execution"
          className={classification ? "kanban-detail-summary-second-row-start" : undefined}
        >
          {formatTaskDetailsExecutionTime(deriveTaskExecutionTimeDurationMs(task))}
        </DetailField>
        <DetailField label="Planner model">{formatTaskModel(metadata?.plannerModel)}</DetailField>
        <DetailField label="Execution model" className="kanban-detail-summary-execution-model">
          {formatTaskModel(scheduler?.executionModel)}
        </DetailField>
        {classification ? (
          <>
            <DetailField label="Type">{classification.workType}</DetailField>
            <DetailField label="Area">{classification.area}</DetailField>
          </>
        ) : null}
      </DetailBoxGroup>
    </section>
  );
}

export function TaskGeneralInfoSection({
  task,
  metadata,
  scheduler,
  traceability,
  nextActionText,
  blockerItems,
  canResumeTask,
  onResumeDispatcher,
  dispatcherError,
}: {
  task: TaskSummary;
  metadata: KanbanMetadata | null;
  scheduler: KanbanMetadata["scheduler"];
  traceability: KanbanSessionTraceability;
  nextActionText: KanbanCard["nextAction"];
  blockerItems: string[];
  canResumeTask: boolean;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherError: string | null;
}) {
  return (
    <section className="kanban-detail-section kanban-detail-general-info">
      <h3>General info</h3>
      <p className="kanban-detail-field kanban-detail-value">{nextActionText}</p>
      <dl className="kanban-detail-grid kanban-detail-metadata-grid">
        <DetailField label="Last outcome" className="kanban-detail-field-wide">
          {metadataText(scheduler?.lastOutcome)}
        </DetailField>
        <DetailField label="AI session" className="kanban-detail-field-wide">
          <span className="kanban-ai-session-value">
            <span>{metadataText(scheduler?.piSession ?? traceability.reason)}</span>
            <AiSessionResume
              sessionPath={scheduler?.piSessionPath}
              sessionName={scheduler?.piSessionName}
              reasonId={`kanban-ai-session-resume-reason-${task.id}`}
            />
          </span>
        </DetailField>
      </dl>
      <DetailBoxGroup label="Run and version fields" className="kanban-detail-compact-group">
        <DetailField label="Last updated">{metadataText(metadata?.lastUpdated)}</DetailField>
        <DetailField label="Run ID" className="kanban-detail-field-noisy">
          {metadataText(scheduler?.runId)}
        </DetailField>
        <DetailField label="Created with Pivan">
          {metadata?.createdWithPivanVersion || "Unknown"}
        </DetailField>
        <DetailField label="Implemented with Pivan">
          {metadata?.firstImplementationPivanVersion || "Unknown"}
        </DetailField>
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
      {metadata?.guardrails.length ? (
        <div>
          <p>
            Engineering observations constrain their delivery actions, not authorized analysis or
            repair.
          </p>
          <ul className="kanban-detail-list compact" aria-label="Engineering observations">
            {metadata.guardrails.map((guardrail, index) => (
              <li key={`${index}:${guardrail.label}`}>
                {guardrail.label}: {getKanbanGuardrailStatus(guardrail)}
                {guardrail.reason ? ` — ${guardrail.reason}` : ""}
                {guardrail.evidence ? ` (${guardrail.evidence})` : ""}
              </li>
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
