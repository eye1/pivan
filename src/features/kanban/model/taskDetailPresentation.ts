import {
  formatCharacterDelta,
  formatCount,
  formatDelta,
  type ChangeSize,
} from "../../../shared/changeSize";
import {
  deriveTaskBrief,
  getKanbanGuardrailStatus,
  getKanbanLaneTitle,
  type KanbanCard,
} from "./kanbanBoard";
import { formatSchedulerSessionCost } from "./kanbanScheduler";
import {
  deriveTaskExecutionTimeDurationMs,
  formatTaskDetailsExecutionTime,
} from "./kanbanVelocity";
import { formatTaskModel } from "./modelIdentity";

function metadataText(value: string | null | undefined, fallback = "—") {
  return value == null || value === "" ? fallback : String(value);
}

function projectTaskBrief({ task, metadata, laneId }: KanbanCard) {
  const classification = metadata?.classification;
  return {
    text: deriveTaskBrief(task, metadata),
    classified: Boolean(classification),
    secondRowStart: classification ? "Execution" : "Impl. Cost",
    fields: [
      { label: "Status", value: metadataText(task.statusText, "unknown") },
      { label: "Progress", value: `${task.progressPercent ?? 0}%` },
      { label: "Lane", value: getKanbanLaneTitle(laneId) },
      {
        label: "Planning cost",
        value: formatSchedulerSessionCost(metadata?.planningSessionCostUsd),
      },
      {
        label: "Impl. Cost",
        value: formatSchedulerSessionCost(metadata?.scheduler?.sessionCostUsd),
      },
      {
        label: "Execution",
        value: formatTaskDetailsExecutionTime(deriveTaskExecutionTimeDurationMs(task)),
      },
      { label: "Planner model", value: formatTaskModel(metadata?.plannerModel) },
      { label: "Execution model", value: formatTaskModel(metadata?.scheduler?.executionModel) },
      ...(classification
        ? [
            { label: "Type", value: classification.workType },
            { label: "Area", value: classification.area },
          ]
        : []),
    ],
  };
}

function projectEvidence(evidence: string | null | undefined, outcome: string | null | undefined) {
  const items = (evidence ?? "")
    .split(/\r?\n|;\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0
    ? { items, muted: false }
    : { items: [outcome?.trim() || "No explicit evidence recorded yet."], muted: true };
}

export function projectTaskDetails(card: KanbanCard, traceabilityReason: string | null) {
  const metadata = card.metadata;
  const scheduler = metadata?.scheduler;
  return {
    brief: projectTaskBrief(card),
    general: {
      nextAction: metadata?.handoffNextAction ?? card.nextAction,
      lastOutcome: metadataText(scheduler?.lastOutcome),
      aiSession: metadataText(scheduler?.piSession ?? traceabilityReason),
      runFields: [
        { label: "Last updated", value: metadataText(metadata?.lastUpdated) },
        { label: "Run ID", value: metadataText(scheduler?.runId) },
        { label: "Created with Pivan", value: metadata?.createdWithPivanVersion || "Unknown" },
        {
          label: "Implemented with Pivan",
          value: metadata?.firstImplementationPivanVersion || "Unknown",
        },
      ],
      observations: (metadata?.guardrails ?? []).map((guardrail, index) => {
        const { label, reason, evidence } = guardrail;
        return {
          key: `${index}:${label}`,
          text: `${label}: ${getKanbanGuardrailStatus(guardrail)}${reason ? ` — ${reason}` : ""}${evidence ? ` (${evidence})` : ""}`,
        };
      }),
    },
    evidence: projectEvidence(metadata?.handoffEvidence, scheduler?.lastOutcome),
  };
}

export function formatRecordedChangeSizeSummary(size: ChangeSize): string {
  const total = size.totals.headline;
  return `Change size · ${formatCount(total.files)} ${total.files === 1 ? "file" : "files"} · ${formatDelta(total.linesAdded, total.linesRemoved)} lines · ${formatCharacterDelta(total)} chars`;
}
