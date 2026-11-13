import type { KanbanTask as TaskSummary } from "../domain/runContract";
import { isActiveDispatcherRun } from "../domain/index";
import { isProposedTask } from "../../../shared/taskCreation";
import { normalizeSingleLine } from "./kanbanSchedulerPolicy";
import {
  KANBAN_SCHEDULER_RUN_STATES,
  type KanbanSchedulerRunState,
} from "../domain/schedulerTypes";
import { buildKanbanInterruptedResumePrompt } from "../prompts/kanbanHandoffPrompts";

export { normalizeKanbanStartHitlGates } from "./kanbanSchedulerPolicy";
export { assertKanbanFinalizationState, buildKanbanSchedulerFiles } from "./kanbanMetadataWriter";

const TERMINAL_LIFECYCLE_STATUS_MARKERS = ["✅ Done", "❌ Cancelled"];
const DEAD_SESSION_SIGNAL =
  "Recorded Pi RPC session is not live in the GUI; resume available by opening a clean AI session and resuming the preserved AI session file.";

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

function parseKanbanPiSessionLink(value: string | null | undefined): KanbanPiSessionLink {
  const normalized = normalizeSingleLine(value);
  if (!normalized || normalized === "none") return { rpcSessionId: null, cockpitSessionId: null };
  const cockpitMatch = /(?:^|\s)cockpit:(\d+)(?:\s|$)/.exec(normalized);
  const rpcSessionId = normalized.split(/\s+/)[0] || null;
  return {
    rpcSessionId,
    cockpitSessionId: cockpitMatch ? Number(cockpitMatch[1]) : null,
  };
}

/** Current registration or exact current transcript, never names, assignment or selected tab. */
export function resolveKanbanLiveSession(
  piSession: string | null | undefined,
  piSessionPath: string | null | undefined,
  liveCockpitSessionIds: readonly number[],
  rpcSessionIdByCockpitId?: Readonly<Record<number, string>>,
  sessionPathsByRpcId: Readonly<Record<string, string | null>> = {},
): { rpcSessionId: string; cockpitSessionId: number } | null {
  if (!piSession || !/^\S+(?:\s+cockpit:\d+)?$/.test(piSession.trim())) return null;
  const link = parseKanbanPiSessionLink(piSession);
  if (!link.rpcSessionId) return null;
  const matches = [...new Set(liveCockpitSessionIds)].flatMap((id) => {
    const rpc = rpcSessionIdByCockpitId?.[id];
    const currentPath = rpc ? sessionPathsByRpcId[rpc] : null;
    // Both paths come from existing native identity observations. Do not guess
    // aliases, basenames or fork equivalence, or let a known switch keep an old link live.
    const exactFile = Boolean(piSessionPath?.startsWith("/") && currentPath === piSessionPath);
    const recordedIdentity =
      (link.cockpitSessionId === null || link.cockpitSessionId === id) &&
      (rpc !== undefined ? rpc === link.rpcSessionId : link.cockpitSessionId === id) &&
      !(currentPath && piSessionPath && currentPath !== piSessionPath);
    return recordedIdentity || exactFile
      ? [{ rpcSessionId: rpc ?? link.rpcSessionId!, cockpitSessionId: id }]
      : [];
  });
  // An ambiguous registration is not affirmative live-worker/navigation evidence.
  return matches.length === 1 ? matches[0] : null;
}

export function deriveKanbanSessionTraceability(
  task: TaskSummary,
  liveCockpitSessionIds: number[] = [],
  localAvailability: KanbanLocalSessionAvailability = {},
  rpcSessionIdByCockpitId?: Readonly<Record<number, string>>,
  sessionPathsByRpcId?: Readonly<Record<string, string | null>>,
): KanbanSessionTraceability {
  const scheduler = task.kanban?.scheduler ?? null;
  const runState = normalizeSingleLine(scheduler?.runState) as KanbanSchedulerRunState;
  const piSession = normalizeSingleLine(scheduler?.piSession);
  const link = parseKanbanPiSessionLink(piSession);
  const activeRecordedRun = isActiveDispatcherRun(runState);
  const liveLinkedSession = Boolean(
    resolveKanbanLiveSession(
      piSession,
      scheduler?.piSessionPath,
      liveCockpitSessionIds,
      rpcSessionIdByCockpitId,
      sessionPathsByRpcId,
    ),
  );
  const hasRecordedSchedulerSession = Boolean(
    normalizeSingleLine(scheduler?.runId) &&
    link.rpcSessionId &&
    /^\S+(?:\s+cockpit:\d+)?$/.test(piSession) &&
    KANBAN_SCHEDULER_RUN_STATES.includes(runState),
  );
  const terminalLifecycleStatus = TERMINAL_LIFECYCLE_STATUS_MARKERS.some((marker) =>
    (task.statusText ?? "").includes(marker),
  );
  const closedRecordedRunCanResume = Boolean(
    hasRecordedSchedulerSession &&
    !liveLinkedSession &&
    !terminalLifecycleStatus &&
    !isProposedTask(task) &&
    runState !== "cancelled",
  );
  const localSessionPath = localAvailability.localSessionPath ?? null;
  const resumeAvailable = closedRecordedRunCanResume && Boolean(localSessionPath);

  return {
    activeRecordedRun,
    liveLinkedSession,
    resumeAvailable,
    localSessionPath,
    reason: resumeAvailable ? DEAD_SESSION_SIGNAL : null,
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
  resumePrompt,
}: {
  task: TaskSummary;
  timestamp: string;
  resumePrompt?: string;
}) {
  const scheduler = task.kanban?.scheduler;
  if (!scheduler?.runId || !scheduler.piSession) return null;
  const runState = normalizeSingleLine(scheduler.runState) as KanbanSchedulerRunState;
  if (!isActiveDispatcherRun(runState)) return null;
  const outcome = `Recorded Pi RPC session ${scheduler.piSession} is not live in the GUI; resume available by opening a clean AI session and resuming the preserved AI session file.`;
  return {
    runState: "needs-operator",
    runId: scheduler.runId,
    attempt: scheduler.attempt ?? 1,
    controller: scheduler.controller ?? "gui-kanban-one-click",
    taskPath: scheduler.taskPath ?? task.path,
    version: scheduler.version ?? null,
    piSession: scheduler.piSession,
    piSessionName: scheduler.piSessionName,
    piSessionPath: scheduler.piSessionPath,
    lastHeartbeat: timestamp,
    stopReason: outcome,
    lastOutcome: outcome,
    nextAction:
      "Resume task run or review the interrupted Pi RPC session before starting another run.",
    resumePrompt:
      resumePrompt ??
      buildKanbanInterruptedResumePrompt({ taskId: task.id, runId: scheduler.runId }),
    evidence: outcome,
    traceSummary: `Kanban reconciliation marked run ${scheduler.runId} as interrupted: ${outcome}`,
  };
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
