import {
  formatCharacterDelta,
  formatCount,
  formatDelta,
  sumChangeSizes,
  type ChangeSizeBreakdown,
  type ChangeSizeMetric,
} from "../../../shared/changeSize";
import {
  deriveTaskBrief,
  getKanbanGuardrailStatus,
  getKanbanLaneTitle,
  type KanbanCard,
} from "./kanbanBoard";
import { isCancelledTask } from "../../../parsers/status-helpers";
import type { TaskSummary } from "../../../types";
import type { TaskSessionDetails, TaskSessionKind } from "../../../shared/kanban";
import type { KanbanBranchPrSnapshot } from "./kanbanBranchPr";
import { formatTaskModel } from "./modelIdentity";
import { summarizeCiTime } from "./prCiTime";
import type { GitStatusInventory } from "../../git/domain/gitInventory";

export function gitContextFailure(inventory: GitStatusInventory) {
  return inventory.phase === "failed"
    ? `Git status unavailable — scan failed. ${inventory.error ?? "Retry with Refresh Git context."} ${inventory.statuses ? "Last-known facts are unconfirmed." : "No observation available."}`
    : null;
}

function metadataText(value: string | null | undefined, fallback = "—") {
  return value == null || value === "" ? fallback : String(value);
}

const verdictLabels = {
  keep: "Keep",
  followUp: "Follow up",
  reconsider: "Reconsider",
  recorded: "Reviewed",
};

type ReviewStatus = TaskSessionDetails["reviewed"];

type BriefField = {
  label: string;
  value: string;
  warning?: boolean;
  classification?: boolean;
};

function reviewLabel(task: TaskSummary, reviewed: ReviewStatus | undefined) {
  const verdict = task.reviewVerdict ?? (task.hasReview ? "recorded" : undefined);
  if (verdict) return verdictLabels[verdict];
  if (reviewed === "yes") return "Reviewed";
  if (reviewed === "notNeeded") return "Not needed";
  if (isCancelledTask(task)) return null;
  if (reviewed === "unknown") return "Unknown";
  return reviewed === "no" ? "Not reviewed" : null;
}

function taskIndicators(task: TaskSummary, reviewed: ReviewStatus | undefined): BriefField[] {
  const fields: BriefField[] = [];
  const review = reviewLabel(task, reviewed);
  if (review) fields.push({ label: "Review", value: review });
  const total = task.frictionCount ?? 0;
  const unprocessed = task.unprocessedFrictionCount;
  if (total > 0 && unprocessed != null) {
    fields.push({
      label: "Friction",
      value: `${total - unprocessed} of ${total} processed`,
      warning: unprocessed > 0,
    });
  }
  return fields;
}

function projectTaskBrief({ task, metadata, laneId }: KanbanCard, reviewed?: ReviewStatus) {
  const classification = metadata?.classification;
  return {
    text: deriveTaskBrief(task, metadata),
    fields: [
      { label: "Status", value: metadataText(task.statusText, "unknown") },
      { label: "Progress", value: `${task.progressPercent ?? 0}%` },
      { label: "Lane", value: getKanbanLaneTitle(laneId) },
      ...taskIndicators(task, reviewed),
      ...(classification
        ? [
            { label: "Type", value: classification.workType, classification: true },
            { label: "Area", value: classification.area, classification: true },
          ]
        : []),
    ] satisfies BriefField[],
  };
}

const sessionKindLabel: Record<TaskSessionKind, string> = {
  planning: "Planning",
  implementation: "Implementation",
  review: "Review",
  followUpFixes: "Follow-up",
};

export function formatMeasurement(formatted: string | null, incomplete: boolean) {
  if (formatted === null) return incomplete ? "Unknown" : "—";
  return incomplete ? `${formatted} + unknown` : formatted;
}

export function formatSessionCost(known: number | null) {
  if (known === null) return null;
  const small = known > 0 && known < 0.01;
  const cost = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: small ? 4 : 2,
    maximumFractionDigits: small ? 6 : 2,
  }).format(known);
  return cost;
}

function formatTurns(turns: number | null) {
  return turns === null ? null : `${formatCount(turns)} ${turns === 1 ? "turn" : "turns"}`;
}

function formatWorkingTime(durationMs: number | null): string | null {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return null;

  const totalMinutes = Math.round(durationMs / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  return (
    [days ? `${days} d` : null, hours ? `${hours} h` : null, minutes ? `${minutes} min` : null]
      .filter(Boolean)
      .join(" ") || "0 min"
  );
}

function sumKnown(values: (number | null)[]) {
  return values.reduce<number | null>(
    (sum, value) => (value === null ? sum : (sum ?? 0) + value),
    null,
  );
}

export function projectTaskSessions({ rows }: TaskSessionDetails) {
  const totalTurns = formatTurns(sumKnown(rows.map(({ turns }) => turns)));
  return {
    totalTurns: rows.length
      ? totalTurns === null
        ? "Unknown turns"
        : formatMeasurement(
            totalTurns,
            rows.some(({ turns }) => turns === null),
          )
      : "—",
    totalCost: formatMeasurement(
      formatSessionCost(sumKnown(rows.map(({ knownCostUsd }) => knownCostUsd))),
      rows.some(({ incomplete }) => incomplete),
    ),
    totalWorkingTime: formatMeasurement(
      formatWorkingTime(sumKnown(rows.map(({ workingMs }) => workingMs))),
      rows.some(({ timeIncomplete }) => timeIncomplete),
    ),
    rows: rows.map(
      ({ kind, model, turns, knownCostUsd, incomplete, workingMs, timeIncomplete }) => ({
        kind: sessionKindLabel[kind],
        model: formatTaskModel(model),
        turns: formatTurns(turns) ?? "Unknown turns",
        cost: formatMeasurement(formatSessionCost(knownCostUsd), incomplete),
        workingTime: formatMeasurement(formatWorkingTime(workingMs), timeIncomplete),
      }),
    ),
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

export function projectTaskDetails(
  card: KanbanCard,
  traceabilityReason: string | null,
  reviewed?: ReviewStatus,
  hasResumeSession = false,
) {
  const metadata = card.metadata;
  const scheduler = metadata?.scheduler;
  const value = (text: string | null | undefined) => text?.trim() || null;
  const aiSession = value(scheduler?.piSession) ?? value(traceabilityReason);
  return {
    brief: projectTaskBrief(card, reviewed),
    general: {
      nextAction: metadata?.handoffNextAction ?? card.nextAction,
      lastOutcome: value(scheduler?.lastOutcome),
      aiSession: aiSession || hasResumeSession ? { value: aiSession } : null,
      runFields: [
        { label: "Last updated", value: value(metadata?.lastUpdated) },
        { label: "Run ID", value: value(scheduler?.runId) },
        { label: "Created with Pivan", value: value(metadata?.createdWithPivanVersion) },
        {
          label: "Implemented with Pivan",
          value: value(metadata?.firstImplementationPivanVersion),
        },
      ].filter((field): field is { label: string; value: string } => field.value !== null),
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

export function summarizeTaskPrMeasurements(
  prs: KanbanBranchPrSnapshot["repositoryRecords"][number]["pullRequests"],
) {
  const sizes = prs.flatMap(({ changeSize }) => (changeSize ? [changeSize] : []));
  const timings = prs.flatMap(({ ciTime }) => (ciTime ? [ciTime] : []));
  const runs = timings.flatMap(({ runs }) => runs);
  return {
    prCount: prs.length,
    size: sizes.length ? { covered: sizes.length, breakdown: sumChangeSizes(sizes) } : null,
    ci: runs.length ? { covered: timings.length, totals: summarizeCiTime(runs) } : null,
  };
}

export function recordedChangeSizeSummaryParts(
  size: ChangeSizeBreakdown,
  metric: ChangeSizeMetric,
) {
  const total = size.totals.headline;
  return {
    files: formatCount(total.files),
    fileUnit: total.files === 1 ? "file" : "files",
    delta:
      metric === "characters"
        ? formatCharacterDelta(total)
        : formatDelta(total.linesAdded, total.linesRemoved),
    unit: metric === "characters" ? "chars" : "lines",
  };
}
