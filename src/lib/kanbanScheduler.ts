import type { KanbanMetadata, TaskSummary } from "../types";
import { isTaskCreationFinalized, taskCreationNotFinalizedReason } from "./taskCreationState";
import { normalizeSingleLine } from "./kanbanSchedulerPolicy";
import type { KanbanSchedulerRunState } from "./kanbanSchedulerTypes";
import { buildKanbanInterruptedResumePrompt } from "../promptTemplates/kanbanHandoffPrompts";

export type {
  KanbanStartHitlGates,
  KanbanStartSessionOverrides,
  KanbanStartNavigationOptions,
} from "./kanbanSchedulerTypes";
export { normalizeKanbanStartHitlGates } from "./kanbanSchedulerPolicy";
export { buildSingleCardDispatcherPrompt } from "./kanbanPromptTemplate";
export { assertKanbanFinalizationState, buildKanbanSchedulerFiles } from "./kanbanMetadataWriter";

export type KanbanSchedulerEligibility = {
  eligible: boolean;
  reasons: string[];
};

const OPERATOR_ONLY_LANES = new Set(["Integrate", "Done"]);

const UNSAFE_STATUS_MARKERS = ["✅ Done", "❌ Cancelled", "🔴 Blocked"];
const TERMINAL_LIFECYCLE_STATUS_MARKERS = ["✅ Done", "❌ Cancelled"];
const ACTIVE_DISPATCHER_STATES = new Set<KanbanSchedulerRunState>([
  "queued",
  "preflight",
  "starting",
  "running",
  "pausing",
  "stopping",
  "handoff-writing",
]);
const OPERATOR_GATE_STATES = new Set<KanbanSchedulerRunState>(["blocked", "needs-operator"]);
const NON_RESUMABLE_TERMINAL_RUN_STATES = new Set<KanbanSchedulerRunState>([
  "succeeded",
  "cancelled",
]);
const CIRCUIT_BREAKER_STATES = new Set<KanbanSchedulerRunState>(["failed", "timeout", "cancelled"]);
const CIRCUIT_BREAKER_ATTEMPT_LIMIT = 3;

const DEAD_SESSION_SIGNAL =
  "Recorded Pi RPC session is not live in the GUI; resume available by opening a clean AI session and resuming the preserved AI session file.";

function autonomyRank(metadata: KanbanMetadata | null | undefined): number {
  const raw = metadata?.autonomyLevel ?? "";
  const match = /A(\d)/i.exec(raw);
  return match ? Number(match[1]) : 0;
}

export function deriveSingleCardDispatcherEligibility(
  task: TaskSummary,
): KanbanSchedulerEligibility {
  const reasons: string[] = [];
  const metadata = task.kanban ?? null;
  const status = task.statusText ?? "";
  const lane = metadata?.currentLane ?? "";
  const scheduler = metadata?.scheduler;
  const runState = normalizeSingleLine(scheduler?.runState) as KanbanSchedulerRunState;
  const attempt = scheduler?.attempt ?? 0;

  if (!isTaskCreationFinalized(task)) reasons.push(taskCreationNotFinalizedReason());
  if (UNSAFE_STATUS_MARKERS.some((marker) => status.includes(marker))) {
    reasons.push(`Task lifecycle status is not dispatchable: ${status || "unknown"}.`);
  }
  if (metadata && metadata.modeType !== "Dispatcher-managed") {
    reasons.push("Workflow mode must be Dispatcher-managed.");
  }
  if (OPERATOR_ONLY_LANES.has(lane)) reasons.push(`${lane} lane remains operator-only.`);
  if (metadata && autonomyRank(metadata) < 1) reasons.push("Autonomy level must be A1 or higher.");
  if (
    metadata?.guardrails.some((guardrail) => {
      const statusValue = guardrail.status ?? (guardrail.checked ? "passed" : null);
      return statusValue === "failed" || statusValue === "needs-operator";
    })
  ) {
    reasons.push("A failed or needs-operator guardrail blocks dispatch.");
  }
  if (ACTIVE_DISPATCHER_STATES.has(runState)) {
    reasons.push(`Workflow run ${scheduler?.runId ?? "unknown"} is already active.`);
  }
  if (OPERATOR_GATE_STATES.has(runState)) {
    reasons.push(`Workflow run ${scheduler?.runId ?? "unknown"} needs operator review.`);
  }
  if (attempt >= CIRCUIT_BREAKER_ATTEMPT_LIMIT && CIRCUIT_BREAKER_STATES.has(runState)) {
    reasons.push(
      `Circuit breaker: ${CIRCUIT_BREAKER_ATTEMPT_LIMIT} failed/no-progress dispatcher attempts require operator review.`,
    );
  }

  return { eligible: reasons.length === 0, reasons };
}

type KanbanPiSessionLink = {
  rpcSessionId: string | null;
  cockpitSessionId: number | null;
};

export type KanbanLocalSessionAvailability = {
  localSessionPath?: string | null;
};

export type KanbanSessionTraceability = {
  activeRecordedRun: boolean;
  liveLinkedSession: boolean;
  resumeAvailable: boolean;
  localSessionPath: string | null;
  reason: string | null;
  runId: string | null;
  piSession: string | null;
  piSessionName: string | null;
  piSessionPath: string | null;
  rpcSessionId: string | null;
  cockpitSessionId: number | null;
};

export function parseKanbanPiSessionLink(value: string | null | undefined): KanbanPiSessionLink {
  const normalized = normalizeSingleLine(value);
  if (!normalized || normalized === "none") return { rpcSessionId: null, cockpitSessionId: null };
  const cockpitMatch = /(?:^|\s)cockpit:(\d+)(?:\s|$)/.exec(normalized);
  const rpcSessionId = normalized.split(/\s+/)[0] || null;
  return {
    rpcSessionId,
    cockpitSessionId: cockpitMatch ? Number(cockpitMatch[1]) : null,
  };
}

export function deriveKanbanSessionTraceability(
  task: TaskSummary,
  liveCockpitSessionIds: number[] = [],
  localAvailability: KanbanLocalSessionAvailability = {},
): KanbanSessionTraceability {
  const scheduler = task.kanban?.scheduler ?? null;
  const runState = normalizeSingleLine(scheduler?.runState) as KanbanSchedulerRunState;
  const piSession = normalizeSingleLine(scheduler?.piSession);
  const link = parseKanbanPiSessionLink(piSession);
  const activeRecordedRun = ACTIVE_DISPATCHER_STATES.has(runState);
  const liveLinkedSession = Boolean(
    link.cockpitSessionId !== null && liveCockpitSessionIds.includes(link.cockpitSessionId),
  );
  const signal = [task.kanban?.substate, scheduler?.lastOutcome, task.kanban?.handoffResumePrompt]
    .map((value) => normalizeSingleLine(value).toLowerCase())
    .join(" ");
  const explicitInterrupted =
    signal.includes("resume available") ||
    signal.includes("not live") ||
    signal.includes("interrupted") ||
    signal.includes("preserved pi session") ||
    signal.includes("preserved ai session");
  const hasRecordedSchedulerSession = Boolean(
    scheduler?.runId &&
    piSession &&
    (link.rpcSessionId || scheduler?.piSessionName || scheduler?.piSessionPath),
  );
  const terminalLifecycleStatus = TERMINAL_LIFECYCLE_STATUS_MARKERS.some((marker) =>
    (task.statusText ?? "").includes(marker),
  );
  const nonResumableTerminalRun = NON_RESUMABLE_TERMINAL_RUN_STATES.has(runState);
  const closedRecordedRunCanResume = Boolean(
    hasRecordedSchedulerSession &&
    !liveLinkedSession &&
    !terminalLifecycleStatus &&
    !nonResumableTerminalRun &&
    (activeRecordedRun || OPERATOR_GATE_STATES.has(runState) || explicitInterrupted),
  );
  const localSessionPath = localAvailability.localSessionPath ?? null;
  const resumeAvailable = closedRecordedRunCanResume && Boolean(localSessionPath);

  return {
    activeRecordedRun,
    liveLinkedSession,
    resumeAvailable,
    localSessionPath,
    reason: resumeAvailable
      ? activeRecordedRun || OPERATOR_GATE_STATES.has(runState)
        ? DEAD_SESSION_SIGNAL
        : "Recorded run is interrupted; resume available."
      : null,
    runId: scheduler?.runId ?? null,
    piSession: piSession || null,
    piSessionName: scheduler?.piSessionName ?? null,
    piSessionPath: scheduler?.piSessionPath ?? null,
    rpcSessionId: link.rpcSessionId,
    cockpitSessionId: link.cockpitSessionId,
  };
}

export function buildMissingSessionReconciliationRequest({
  task,
  timestamp,
  deadlineExceeded = false,
  resumePrompt,
}: {
  task: TaskSummary;
  timestamp: string;
  deadlineExceeded?: boolean;
  resumePrompt?: string;
}) {
  const scheduler = task.kanban?.scheduler;
  if (!scheduler?.runId || !scheduler.piSession) return null;
  const runState = normalizeSingleLine(scheduler.runState) as KanbanSchedulerRunState;
  if (!ACTIVE_DISPATCHER_STATES.has(runState)) return null;
  const outcome = deadlineExceeded
    ? `Recorded Pi RPC session ${scheduler.piSession} missed its deadline; resume requires operator review.`
    : `Recorded Pi RPC session ${scheduler.piSession} is not live in the GUI; resume available by opening a clean AI session and resuming the preserved AI session file.`;
  return {
    runState: deadlineExceeded ? "timeout" : "needs-operator",
    runId: scheduler.runId,
    attempt: scheduler.attempt ?? 1,
    controller: scheduler.controller ?? "gui-kanban-one-click",
    taskPath: scheduler.taskPath ?? task.path,
    version: scheduler.version ?? null,
    piSession: scheduler.piSession,
    piSessionName: scheduler.piSessionName,
    piSessionPath: scheduler.piSessionPath,
    deadline: scheduler.deadline,
    lastHeartbeat: timestamp,
    stopReason: outcome,
    lastOutcome: outcome,
    nextAction:
      "Resume task run or review the interrupted Pi RPC session before starting another run.",
    resumePrompt:
      resumePrompt ??
      buildKanbanInterruptedResumePrompt({ taskId: task.id, runId: scheduler.runId }),
    evidence: outcome,
    traceSummary: `Kanban reconciliation marked run ${scheduler.runId} as ${deadlineExceeded ? "timeout" : "interrupted"}: ${outcome}`,
  };
}

export function formatSchedulerRunState(value: string | null | undefined) {
  const normalized = normalizeSingleLine(value);
  return normalized ? normalized : "idle";
}

export function formatSchedulerSessionCost(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return "not recorded";
  }
  const smallNonZeroCost = value > 0 && value < 0.01;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: smallNonZeroCost ? 4 : 2,
    maximumFractionDigits: smallNonZeroCost ? 6 : 2,
  }).format(value);
}

export function createSchedulerRunId(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `workflow-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}
