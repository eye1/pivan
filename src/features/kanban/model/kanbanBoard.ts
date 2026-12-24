import type { EpicSummary, TaskSummary } from "../../../types";
import type {
  KanbanGuardrail,
  KanbanGuardrailStatus,
  KanbanLane as CanonicalKanbanLane,
  KanbanMetadata,
} from "../../../shared/kanban";
import { isActiveTask, isDoneTask } from "../../../parsers/status-helpers";
import {
  isProposedTask,
  isTaskVisibleInKanbanCards,
  proposedTaskReviewNextAction,
} from "../../../shared/taskCreation";
import { cleanBriefText } from "../../../shared/documents/task-brief-text";
import { readTaskTerminalTimestamp } from "./taskTerminalTimestamp";

import { shouldShowFrictionBadge } from "./frictionBadge";

export { closedFrictionFilesToWatch } from "./frictionBadge";

export type KanbanLaneId = "intake" | "coding" | "qa" | "review-pr" | "done";
export type KanbanTaskAgeFilterValue = "1d" | "2d" | "3d" | "7d" | "14d" | "30d" | "all";

export type KanbanLane = {
  id: KanbanLaneId;
  canonicalValue: CanonicalKanbanLane;
  title: string;
  description: string;
};

export const KANBAN_LANES: KanbanLane[] = [
  {
    id: "intake",
    canonicalValue: "Intake",
    title: "Intake",
    description: "Captured task tickets awaiting activation",
  },
  {
    id: "coding",
    canonicalValue: "Coding",
    title: "Implementation",
    description: "Implementation or artifact production",
  },
  {
    id: "qa",
    canonicalValue: "QA",
    title: "Validation",
    description: "Assess readiness against agreed requirements",
  },
  {
    id: "review-pr",
    canonicalValue: "Review/PR",
    title: "Delivery",
    description: "Get validated output to its agreed destination",
  },
  {
    id: "done",
    canonicalValue: "Done",
    title: "Done",
    description: "Accepted, closed, or cancelled",
  },
];

const KANBAN_TASK_AGE_FILTER_DAYS: Record<Exclude<KanbanTaskAgeFilterValue, "all">, number> = {
  "1d": 1,
  "2d": 2,
  "3d": 3,
  "7d": 7,
  "14d": 14,
  "30d": 30,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

type KanbanCardStatus = "todo" | "active" | "done";

export type KanbanCard = {
  epicId: string;
  epicSlug: string;
  epicPath: string;
  task: TaskSummary;
  laneId: KanbanLaneId;
  status: KanbanCardStatus;
  laneReason: string;
  laneSource: "explicit" | "derived";
  nextAction: string;
  epicTag: string;
  summary: string;
  summarySource: string;
  tooltip: string;
  showNextAction: boolean;
  metadata: KanbanMetadata | null;
  guardrailsPassed: number | null;
  guardrailsTotal: number | null;
  overlays: {
    locked: boolean;
    blocked: boolean;
    qaFailed: boolean;
  };
};

const LANE_BY_ID = Object.fromEntries(KANBAN_LANES.map((lane) => [lane.id, lane])) as Record<
  KanbanLaneId,
  KanbanLane
>;

const KANBAN_LANE_BY_CANONICAL_VALUE: Partial<Record<KanbanMetadata["currentLane"], KanbanLaneId>> =
  {
    ...Object.fromEntries(KANBAN_LANES.map((lane) => [lane.canonicalValue, lane.id])),
    Integrate: "review-pr",
    Cancelled: "done",
  };

function laneFromMetadata(metadata: KanbanMetadata | null): KanbanLaneId | null {
  return metadata ? (KANBAN_LANE_BY_CANONICAL_VALUE[metadata.currentLane] ?? null) : null;
}

export function getKanbanGuardrailStatus(guardrail: KanbanGuardrail): KanbanGuardrailStatus {
  return guardrail.status ?? (guardrail.checked ? "passed" : "not-started");
}

function requiredGuardrails(metadata: KanbanMetadata | null) {
  return (metadata?.guardrails ?? []).filter(
    (guardrail) => getKanbanGuardrailStatus(guardrail) !== "not-required",
  );
}

function guardrailSummary(metadata: KanbanMetadata | null) {
  const guardrails = requiredGuardrails(metadata);
  if (guardrails.length === 0) {
    return { passed: null, total: null };
  }
  return {
    passed: guardrails.filter((guardrail) => getKanbanGuardrailStatus(guardrail) === "passed")
      .length,
    total: guardrails.length,
  };
}

function normalizedStatus(task: TaskSummary) {
  return task.statusText?.toLowerCase() ?? "";
}

function isTodoLikeTask(task: TaskSummary) {
  const status = normalizedStatus(task);
  return (
    !status ||
    status.startsWith("🔴") ||
    status.startsWith("🔵") ||
    status.includes("not started") ||
    status.includes("todo") ||
    status.includes("proposed")
  );
}

function isBlockedTask(task: TaskSummary) {
  const status = normalizedStatus(task);
  return status.startsWith("🔴") || status.includes("blocked");
}

function progressForLane(task: TaskSummary) {
  if (typeof task.progressPercent === "number") return task.progressPercent;
  if (isDoneTask(task)) return 100;
  if (isActiveTask(task)) return 50;
  return 0;
}

function deriveKanbanLane(task: TaskSummary): { laneId: KanbanLaneId; reason: string } {
  if (isDoneTask(task)) {
    return { laneId: "done", reason: "terminal task status" };
  }
  if (isTodoLikeTask(task)) {
    return { laneId: "intake", reason: "todo/not-started task status" };
  }

  const progress = progressForLane(task);
  if (progress >= 100) return { laneId: "done", reason: "100% progress" };
  if (progress >= 95) return { laneId: "review-pr", reason: "95–99% progress" };
  if (progress >= 85) return { laneId: "review-pr", reason: "85–94% progress" };
  if (progress >= 70) return { laneId: "qa", reason: "70–84% progress" };
  return { laneId: "coding", reason: "active task under 70% progress" };
}

function nextActionForLane(laneId: KanbanLaneId) {
  switch (laneId) {
    case "intake":
      return "Activate the task when ready to execute.";
    case "coding":
      return "Continue implementation on the task branch.";
    case "qa":
      return "Run guardrails and capture smoke evidence.";
    case "review-pr":
      return "Deliver the output to its agreed destination.";
    case "done":
      return "Closed or cancelled.";
  }
}

const GENERIC_CARD_TEXT = new Set([
  "activate the task when ready to execute",
  "define plan and checklist",
  "complete planning and entry criteria",
  "record findings and implementation approach",
  "continue implementation on the task branch",
  "run guardrails and capture smoke evidence",
  "open/update pr and process review",
  "deliver the output to its agreed destination",
  "confirm merge/build/deploy approvals",
  "closed or cancelled",
]);

function normalizeCardText(value: string) {
  return value
    .trim()
    .replace(/^created from operator request:\s*/i, "")
    .replace(/^operator request:\s*/i, "")
    .replace(/\s+/g, " ")
    .replace(/[.。]+$/, "")
    .toLowerCase();
}

function tidyCardText(value: string, maxLength = 165) {
  const tidied = value
    .trim()
    .replace(/^created from operator request:\s*/i, "")
    .replace(/^operator request:\s*/i, "")
    .replace(/\s+/g, " ");
  if (tidied.length <= maxLength) return tidied;
  return `${tidied.slice(0, maxLength).trimEnd()}…`;
}

function isLowSignalCardText(value: string | null | undefined) {
  if (!value) return true;
  const normalized = normalizeCardText(value);
  return (
    normalized.length < 12 ||
    GENERIC_CARD_TEXT.has(normalized) ||
    /^phase \d+\b/.test(normalized) ||
    /^define (the )?plan/.test(normalized) ||
    /^write (the )?plan/.test(normalized)
  );
}

function humanizeTaskSlug(slug: string) {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

type BriefCandidate = {
  text: string | null | undefined;
  fullText?: string | null;
  source: string;
};

type CardSummary =
  { text: string; fullText: string; source: string } | { text: string; source: string };

type BriefEntry = {
  inputs: ReadonlyArray<string | null | undefined>;
  summary: CardSummary;
  brief: { text: string; source: string };
};

const briefCache = new Map<string, BriefEntry>();
let briefsRetainedFor: EpicSummary[] | null = null;

function briefCandidates(task: TaskSummary, metadata: KanbanMetadata | null): BriefCandidate[] {
  return [
    { text: task.goalText, fullText: task.briefSources?.goalText, source: "checklist Goal" },
    { text: task.notesText, fullText: task.briefSources?.notesText, source: "checklist Notes" },
    { text: task.planGoalText, fullText: task.briefSources?.planGoalText, source: "plan Goal" },
    {
      text: task.planSummaryText,
      fullText: task.briefSources?.planSummaryText,
      source: "plan Approach",
    },
    { text: metadata?.handoffNextAction, source: "Kanban next action" },
  ];
}

function briefInputs(task: TaskSummary, candidates: BriefCandidate[]) {
  return [task.slug, ...candidates.flatMap((candidate) => [candidate.text, candidate.fullText])];
}

function sameInputs(
  left: ReadonlyArray<string | null | undefined>,
  right: ReadonlyArray<string | null | undefined>,
) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function firstUsefulText(candidates: BriefCandidate[]) {
  for (const candidate of candidates) {
    const cleaned = candidate.text == null ? candidate.text : cleanBriefText(candidate.text);
    if (isLowSignalCardText(cleaned)) continue;
    const fullText =
      candidate.fullText == null ? candidate.fullText : cleanBriefText(candidate.fullText);
    return {
      text: tidyCardText(cleaned ?? ""),
      fullText: fullText || cleaned || "",
      source: candidate.source,
    };
  }
  return null;
}

function selectBrief(task: TaskSummary, metadata: KanbanMetadata | null): BriefEntry {
  const candidates = briefCandidates(task, metadata);
  const inputs = briefInputs(task, candidates);
  const cached = briefCache.get(task.path);
  if (cached && sameInputs(cached.inputs, inputs)) return cached;
  const summary: CardSummary = firstUsefulText(candidates) ?? {
    text: humanizeTaskSlug(task.slug),
    source: "task slug",
  };
  const entry = {
    inputs,
    summary,
    brief: {
      text: tidyCardText("fullText" in summary ? summary.fullText : summary.text, Infinity),
      source: summary.source,
    },
  };
  briefCache.set(task.path, entry);
  return entry;
}

export function retainTaskBriefs(epics: EpicSummary[]) {
  if (epics === briefsRetainedFor) return;
  briefsRetainedFor = epics;
  const live = new Set(epics.flatMap((epic) => epic.tasks.map((task) => task.path)));
  for (const path of briefCache.keys()) {
    if (!live.has(path)) briefCache.delete(path);
  }
}

function deriveCardSummary(task: TaskSummary, metadata: KanbanMetadata | null) {
  return selectBrief(task, metadata).summary;
}

export function deriveTaskBriefSelection(task: TaskSummary, metadata: KanbanMetadata | null) {
  return selectBrief(task, metadata).brief;
}

export function deriveTaskBrief(task: TaskSummary, metadata: KanbanMetadata | null) {
  return deriveTaskBriefSelection(task, metadata).text;
}

function taskStatusCategory(task: TaskSummary): KanbanCardStatus {
  if (isDoneTask(task)) return "done";
  if (isActiveTask(task)) return "active";
  return "todo";
}

function normalizeKanbanUserName(value: string | null | undefined) {
  const normalized = value?.trim().toLocaleLowerCase() ?? "";
  return normalized.length > 0 ? normalized : null;
}

export function isKanbanCardAssociatedWithCurrentUser(
  card: Pick<KanbanCard, "task">,
  currentUserName: string | null | undefined,
) {
  const normalizedCurrentUser = normalizeKanbanUserName(currentUserName);
  if (!normalizedCurrentUser) return false;

  const lockedBy = normalizeKanbanUserName(card.task.lock?.owner);
  if (lockedBy === normalizedCurrentUser) return true;

  const createdBy = normalizeKanbanUserName(card.task.createdBy);
  return createdBy === normalizedCurrentUser;
}

function parseTaskCreatedTime(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const timestamp = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? Date.parse(`${trimmed}T00:00:00Z`)
    : Date.parse(trimmed);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function isKanbanCardVisibleForTaskAge(
  card: Pick<KanbanCard, "task">,
  taskAgeFilter: KanbanTaskAgeFilterValue,
  nowMs = Date.now(),
) {
  if (taskAgeFilter === "all" || !isDoneTask(card.task) || shouldShowFrictionBadge(card.task))
    return true;
  const cutoff = nowMs - KANBAN_TASK_AGE_FILTER_DAYS[taskAgeFilter] * MS_PER_DAY;
  const terminalAt = readTaskTerminalTimestamp(card.task);
  return terminalAt !== null && terminalAt >= cutoff;
}

function sortKanbanCardsByCreatedAt(cards: KanbanCard[]) {
  return cards
    .map((card, index) => ({
      card,
      index,
      createdTime: parseTaskCreatedTime(card.task.createdDate),
    }))
    .sort((left, right) => {
      if (left.createdTime !== null && right.createdTime !== null) {
        if (left.createdTime !== right.createdTime) return right.createdTime - left.createdTime;
        return left.index - right.index;
      }
      if (left.createdTime !== null) return -1;
      if (right.createdTime !== null) return 1;
      return left.index - right.index;
    })
    .map(({ card }) => card);
}

function deriveOverlays(task: TaskSummary, metadata: KanbanMetadata | null) {
  const locked = Boolean(task.lock);
  if (isDoneTask(task)) return { locked, blocked: false, qaFailed: false };

  const substate = metadata?.substate?.toLowerCase() ?? "";
  const schedulerState = metadata?.scheduler?.runState?.toLowerCase() ?? "";
  const blocked =
    isBlockedTask(task) || substate.includes("blocked") || schedulerState === "blocked";
  const qaFailed =
    [
      "qa failed",
      "validation failed",
      "failed guardrail",
      "failed guardrail — needs operator",
    ].includes(substate.trim().replace(/\s+/g, " ")) ||
    (metadata?.guardrails ?? []).some(
      (guardrail) => getKanbanGuardrailStatus(guardrail) === "failed",
    );
  return { locked, blocked, qaFailed };
}

export function deriveKanbanCard(epic: EpicSummary, task: TaskSummary): KanbanCard | null {
  if (!isTaskVisibleInKanbanCards(task)) return null;
  const metadata = task.kanban ?? null;
  const derived = deriveKanbanLane(task);
  const proposal = isProposedTask(task);
  const explicitLane = proposal ? null : laneFromMetadata(metadata);
  const staleTerminalLane = isDoneTask(task) && explicitLane !== null && explicitLane !== "done";
  const laneId = proposal
    ? "intake"
    : staleTerminalLane
      ? "done"
      : (explicitLane ?? derived.laneId);
  const laneSource = explicitLane && !staleTerminalLane ? "explicit" : "derived";
  const laneReason = proposal
    ? "proposed task awaiting explicit approval/finalization"
    : staleTerminalLane
      ? `terminal task status overrides stale kanban.json current lane: ${formatKanbanLane(metadata?.currentLane)}`
      : explicitLane
        ? `kanban.json current lane: ${formatKanbanLane(metadata?.currentLane)}`
        : derived.reason;
  const nextAction = proposal
    ? proposedTaskReviewNextAction()
    : (metadata?.handoffNextAction ?? nextActionForLane(laneId));
  const epicTag = epic.id;
  const summary = deriveCardSummary(task, metadata);
  const { passed, total } = guardrailSummary(metadata);
  return {
    epicId: epic.id,
    epicSlug: epic.slug,
    epicPath: epic.path,
    task,
    laneId,
    status: taskStatusCategory(task),
    laneReason,
    laneSource,
    nextAction,
    epicTag,
    summary: summary.text,
    summarySource: summary.source,
    tooltip: "Open task details.",
    showNextAction:
      !isLowSignalCardText(nextAction) &&
      normalizeCardText(nextAction) !== normalizeCardText(summary.text),
    metadata,
    guardrailsPassed: passed,
    guardrailsTotal: total,
    overlays: deriveOverlays(task, metadata),
  } satisfies KanbanCard;
}

export function deriveKanbanCards(epics: EpicSummary[]): KanbanCard[] {
  return epics.flatMap((epic) => epic.tasks.flatMap((task) => deriveKanbanCard(epic, task) ?? []));
}

export function groupKanbanCardsByLane(cards: KanbanCard[]) {
  const grouped = KANBAN_LANES.reduce(
    (acc, lane) => ({ ...acc, [lane.id]: [] }),
    {} as Record<KanbanLaneId, KanbanCard[]>,
  );
  cards.forEach((card) => {
    grouped[card.laneId].push(card);
  });
  KANBAN_LANES.forEach((lane) => {
    grouped[lane.id] = sortKanbanCardsByCreatedAt(grouped[lane.id]);
  });
  return grouped;
}

export function getKanbanLaneTitle(laneId: KanbanLaneId) {
  return LANE_BY_ID[laneId].title;
}

export function formatKanbanLane(value: string | null | undefined) {
  if (!value) return "Implementation";
  if (value === "Cancelled") return "Cancelled";
  const laneId = KANBAN_LANE_BY_CANONICAL_VALUE[value as KanbanMetadata["currentLane"]];
  return laneId ? getKanbanLaneTitle(laneId) : value;
}
