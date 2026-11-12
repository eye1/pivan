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
import { parseImplementationTimestamp } from "./kanbanImplementationTimestamp";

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
    projectionOnly: boolean;
    running: boolean;
    needsOperator: boolean;
    qaFailed: boolean;
    smokeRequired: boolean;
    skippedGuardrail: boolean;
    highRisk: boolean;
    prReady: boolean;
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

function hasGuardrailStatus(metadata: KanbanMetadata | null, statuses: KanbanGuardrailStatus[]) {
  return (metadata?.guardrails ?? []).some((guardrail) =>
    statuses.includes(getKanbanGuardrailStatus(guardrail)),
  );
}

function isSmokeGuardrail(guardrail: KanbanGuardrail) {
  const haystack = `${guardrail.group ?? ""} ${guardrail.label}`.toLowerCase();
  return haystack.includes("smoke");
}

function needsSmoke(metadata: KanbanMetadata | null) {
  return (metadata?.guardrails ?? []).some((guardrail) => {
    if (!isSmokeGuardrail(guardrail)) return false;
    const status = getKanbanGuardrailStatus(guardrail);
    return status !== "passed" && status !== "not-required" && status !== "skipped";
  });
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

function firstUsefulText(
  candidates: Array<{
    text: string | null | undefined;
    fullText?: string | null;
    source: string;
  }>,
  exclude?: string,
) {
  const excluded = exclude ? normalizeCardText(exclude) : null;
  for (const candidate of candidates) {
    if (isLowSignalCardText(candidate.text)) continue;
    const text = tidyCardText(candidate.text ?? "");
    if (excluded && normalizeCardText(text) === excluded) continue;
    return {
      text,
      fullText: candidate.fullText ?? candidate.text ?? "",
      source: candidate.source,
    };
  }
  return null;
}

function deriveCardSummary(task: TaskSummary, metadata: KanbanMetadata | null) {
  const candidates = [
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
  return (
    firstUsefulText(candidates) ?? {
      text: humanizeTaskSlug(task.slug),
      source: "task slug",
    }
  );
}

/** Details shares the board's source selection and normalization, not its length limit. */
export function deriveTaskBrief(task: TaskSummary, metadata: KanbanMetadata | null) {
  const selected = deriveCardSummary(task, metadata);
  return tidyCardText("fullText" in selected ? selected.fullText : selected.text, Infinity);
}

function taskStatusCategory(task: TaskSummary): KanbanCardStatus {
  if (isDoneTask(task)) return "done";
  if (isActiveTask(task)) return "active";
  return "todo";
}

function lowerOverlaySignalParts(metadata: KanbanMetadata | null) {
  if (!metadata) return "";
  return [
    metadata.substate,
    metadata.handoffNextAction,
    metadata.handoffResumePrompt,
    metadata.handoffEvidence,
    metadata.pushback?.failedCheck,
    metadata.pushback?.observed,
    metadata.pushback?.expected,
    metadata.pushback?.repro,
    metadata.pushback?.evidence,
    metadata.pushback?.returnCriteria,
    metadata.scheduler?.runState,
    metadata.scheduler?.lastOutcome,
    ...metadata.warnings,
    ...metadata.guardrails.flatMap((guardrail) => [
      guardrail.label,
      guardrail.status,
      guardrail.group,
      guardrail.evidence,
      guardrail.reason,
      guardrail.command,
    ]),
  ]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(" ")
    .toLowerCase();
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

function parseTerminalAgeTime(value: string | null | undefined): number | null {
  const explicit = parseImplementationTimestamp(value);
  if (explicit !== null) return explicit;
  // Historical canonical trace headings are local wall time, not UTC instants.
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/.test(value)) return null;
  if (parseImplementationTimestamp(`${value}Z`) === null) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

export function isKanbanCardVisibleForTaskAge(
  card: Pick<KanbanCard, "task">,
  taskAgeFilter: KanbanTaskAgeFilterValue,
  nowMs = Date.now(),
) {
  if (taskAgeFilter === "all" || !isDoneTask(card.task)) return true;
  const cutoff = nowMs - KANBAN_TASK_AGE_FILTER_DAYS[taskAgeFilter] * MS_PER_DAY;
  // Also support legacy summaries without the additive native projection.
  const explicit = (card.task.kanban?.transitions ?? []).reduce<number | null>((latest, entry) => {
    if (entry.toLane?.trim() !== "Done" && entry.toLane?.trim() !== "Cancelled") return latest;
    const at = parseImplementationTimestamp(entry.at);
    return at !== null && (latest === null || at > latest) ? at : latest;
  }, null);
  const terminalAt =
    explicit ??
    parseTerminalAgeTime(card.task.terminalAt) ??
    (card.task.statusText?.startsWith("✅") ? parseTerminalAgeTime(card.task.completedAt) : null);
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

function deriveOverlays({
  task,
  metadata,
  laneId,
}: {
  task: TaskSummary;
  metadata: KanbanMetadata | null;
  laneId: KanbanLaneId;
}) {
  const metadataText = lowerOverlaySignalParts(metadata);
  const substate = metadata?.substate?.toLowerCase() ?? "";
  const schedulerState = metadata?.scheduler?.runState?.toLowerCase() ?? "";
  const deployTargets = (metadata?.repositories ?? [])
    .map((repo) => repo.deployTarget?.toLowerCase() ?? "")
    .filter(Boolean);
  const blocked =
    isBlockedTask(task) || substate.includes("blocked") || schedulerState === "blocked";
  const running =
    Boolean(task.lock) ||
    substate.includes("running") ||
    schedulerState === "starting" ||
    schedulerState === "running";
  const needsOperator =
    substate.includes("needs operator") ||
    substate.includes("waiting external") ||
    schedulerState === "needs-operator" ||
    hasGuardrailStatus(metadata, ["needs-operator"]) ||
    metadataText.includes("operator approval") ||
    metadataText.includes("operator decision");
  const qaFailed =
    [
      "qa failed",
      "validation failed",
      "failed guardrail",
      "failed guardrail — needs operator",
    ].includes(substate.trim().replace(/\s+/g, " ")) || hasGuardrailStatus(metadata, ["failed"]);
  const smokeRequired = needsSmoke(metadata);
  const skippedGuardrail = hasGuardrailStatus(metadata, ["skipped"]);
  const highRisk =
    deployTargets.some((target) => ["prod", "production", "staging"].includes(target)) ||
    (metadata?.repositories.length ?? 0) > 1 ||
    metadataText.includes("protected") ||
    metadataText.includes("deploy") ||
    metadataText.includes("security") ||
    metadataText.includes("migration");
  const prReady =
    laneId === "review-pr" ||
    Boolean(metadata?.repositories.some((repo) => repo.pullRequests.length > 0));

  return {
    locked: Boolean(task.lock),
    blocked,
    projectionOnly: !metadata,
    running,
    needsOperator,
    qaFailed,
    smokeRequired,
    skippedGuardrail,
    highRisk,
    prReady,
  };
}

export function deriveKanbanCards(epics: EpicSummary[]): KanbanCard[] {
  return epics.flatMap((epic) =>
    epic.tasks.filter(isTaskVisibleInKanbanCards).map((task) => {
      const metadata = task.kanban ?? null;
      const derived = deriveKanbanLane(task);
      const proposal = isProposedTask(task);
      const explicitLane = proposal ? null : laneFromMetadata(metadata);
      const staleTerminalLane =
        isDoneTask(task) && explicitLane !== null && explicitLane !== "done";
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
        // Task text is untrusted and may contain internal paths or whole packet paragraphs.
        // Keep its complete sources in Details, not in an incidental native hover.
        tooltip: "Open task details.",
        showNextAction:
          !isLowSignalCardText(nextAction) &&
          normalizeCardText(nextAction) !== normalizeCardText(summary.text),
        metadata,
        guardrailsPassed: passed,
        guardrailsTotal: total,
        overlays: deriveOverlays({ task, metadata, laneId }),
      } satisfies KanbanCard;
    }),
  );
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
