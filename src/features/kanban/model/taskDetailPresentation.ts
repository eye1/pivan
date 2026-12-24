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
import type { TaskSessionDetails, TaskSessionKind } from "../../../shared/kanban";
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
    secondRowStart: classification ? "Execution" : "Lane",
    fields: [
      { label: "Status", value: metadataText(task.statusText, "unknown") },
      { label: "Progress", value: `${task.progressPercent ?? 0}%` },
      { label: "Lane", value: getKanbanLaneTitle(laneId) },
      {
        label: "Execution",
        value: formatTaskDetailsExecutionTime(deriveTaskExecutionTimeDurationMs(task)),
      },
      ...(classification
        ? [
            { label: "Type", value: classification.workType },
            { label: "Area", value: classification.area },
          ]
        : []),
    ],
  };
}

const sessionKindLabel: Record<TaskSessionKind, string> = {
  planning: "Planning",
  implementation: "Implementation",
  review: "Review",
  followUpFixes: "Follow-up fixes",
};

const reviewedLabel: Record<TaskSessionDetails["reviewed"], string> = {
  yes: "Yes",
  no: "No",
  notNeeded: "Not needed",
  unknown: "Unknown",
};

function formatSessionCost(known: number | null, incomplete: boolean) {
  if (known === null) return incomplete ? "Unknown" : "—";
  const small = known > 0 && known < 0.01;
  const cost = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: small ? 4 : 2,
    maximumFractionDigits: small ? 6 : 2,
  }).format(known);
  return incomplete ? `${cost} + unknown` : cost;
}

export function projectTaskSessions({ rows, reviewed, extraFixes }: TaskSessionDetails) {
  const known = rows.flatMap(({ knownCostUsd }) => (knownCostUsd === null ? [] : [knownCostUsd]));
  return {
    total: formatSessionCost(
      known.length ? known.reduce((sum, amount) => sum + amount, 0) : null,
      rows.some(({ incomplete }) => incomplete),
    ),
    reviewed: reviewedLabel[reviewed],
    extraFixes: extraFixes ? "Yes" : "No",
    rows: rows.map(({ kind, model, knownCostUsd, incomplete }) => ({
      kind: sessionKindLabel[kind],
      model: formatTaskModel(model),
      cost: formatSessionCost(knownCostUsd, incomplete),
    })),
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
