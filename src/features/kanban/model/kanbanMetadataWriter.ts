import type { KanbanTask as TaskSummary } from "../domain/runContract";
import type { KanbanLane, KanbanMetadata } from "../../../shared/kanban";
import {
  parseImplementationTimestamp,
  resolveLegacyImplementationStart,
} from "./kanbanImplementationTimestamp";
import {
  DEFAULT_KANBAN_START_EVIDENCE,
  DEFAULT_KANBAN_START_NEXT_ACTION,
  DEFAULT_KANBAN_START_RESUME_PROMPT,
} from "../prompts/kanbanHandoffPrompts";
import {
  KANBAN_SCHEDULER_RUN_STATES,
  type BuildKanbanSchedulerFilesInput,
  type BuiltKanbanSchedulerFiles,
  type EffectiveSchedulerRequest,
} from "../domain/schedulerTypes";
import type { KanbanStartHitlGates } from "../domain/startIntent";
import { normalizeKanbanStartHitlGates, normalizeSingleLine } from "./kanbanSchedulerPolicy";
import {
  emptyIntakeKanbanMetadata,
  emptyKanbanMetadata,
  kanbanMetadataFromTask,
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
  toKanbanTimestamp,
} from "./kanbanJson";

function formatKanbanCostFieldValue(cost: number): number | null {
  if (!Number.isFinite(cost) || cost < 0) return null;
  return Number(cost.toFixed(6));
}

function planningCostStartEligibleIntakeMetadata(): KanbanMetadata {
  return {
    ...emptyIntakeKanbanMetadata(),
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    hitlGates: normalizeKanbanStartHitlGates(null),
    returnCount: 0,
  };
}

function isLegacyPlanningCostOnlyIntakeMetadata(metadata: KanbanMetadata): boolean {
  return (
    metadata.modeType === null &&
    metadata.autonomyLevel === null &&
    metadata.ownerSession === null &&
    metadata.hitlGates === null &&
    metadata.currentLane === "Intake" &&
    metadata.substate === "Ready" &&
    metadata.returnCount === null &&
    metadata.targetReturnLane === null &&
    metadata.scheduler === null &&
    metadata.repositories.length === 0 &&
    metadata.transitions.length === 0 &&
    metadata.guardrails.length === 0 &&
    metadata.allowedActions.length === 0 &&
    metadata.forbiddenActions.length === 0 &&
    metadata.stopConditions.length === 0 &&
    metadata.warnings.length === 0 &&
    metadata.historicalExecutionEvidence.length === 0 &&
    metadata.lanePersona === null &&
    metadata.timeBudget === null &&
    metadata.handoffNextAction === null &&
    metadata.handoffResumePrompt === null &&
    metadata.handoffEvidence === null &&
    metadata.pushback === null
  );
}

function ensurePlanningCostStartEligibility(metadata: KanbanMetadata): KanbanMetadata {
  if (!isLegacyPlanningCostOnlyIntakeMetadata(metadata)) return metadata;
  return {
    ...metadata,
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    hitlGates: normalizeKanbanStartHitlGates(null),
    returnCount: metadata.returnCount ?? 0,
  };
}

export function updateKanbanSchedulerSessionCostContent({
  existingKanbanContent,
  cost,
  runId,
  rpcSessionId,
}: {
  existingKanbanContent: string;
  cost: number;
  runId: string;
  rpcSessionId: string;
}): string {
  const costValue = formatKanbanCostFieldValue(cost);
  if (costValue === null) return existingKanbanContent;
  const metadata = parseKanbanJsonContent(existingKanbanContent);
  if (!metadata) throw new Error("Cannot update cost: kanban.json is not schemaVersion 1.");
  if (!metadata.scheduler || metadata.scheduler.runId !== runId) return existingKanbanContent;
  if (!normalizeSingleLine(metadata.scheduler.piSession).split(/\s+/).includes(rpcSessionId)) {
    return existingKanbanContent;
  }
  if (metadata.scheduler.sessionCostUsd === costValue) return existingKanbanContent;
  metadata.scheduler.sessionCostUsd = costValue;
  return stringifyKanbanMetadata(metadata);
}

export function updateKanbanPlanningSessionCostContent({
  existingKanbanContent,
  cost,
  timestamp,
}: {
  existingKanbanContent: string | null;
  cost: number;
  timestamp: string;
}): string | null {
  const costValue = formatKanbanCostFieldValue(cost);
  if (costValue === null) return existingKanbanContent;
  const parsedMetadata = existingKanbanContent
    ? parseKanbanJsonContent(existingKanbanContent)
    : planningCostStartEligibleIntakeMetadata();
  if (!parsedMetadata)
    throw new Error("Cannot update planning cost: kanban.json is not schemaVersion 1.");
  const metadata = ensurePlanningCostStartEligibility(parsedMetadata);
  if (metadata === parsedMetadata && metadata.planningSessionCostUsd === costValue)
    return existingKanbanContent;
  metadata.planningSessionCostUsd = costValue;
  metadata.lastUpdated = toKanbanTimestamp(timestamp);
  return stringifyKanbanMetadata(metadata);
}

export function assertKanbanFinalizationState(kanbanContent: string) {
  const metadata = parseKanbanJsonContent(kanbanContent);
  if (!metadata) throw new Error("Scheduler Kanban content must match schemaVersion 1.");
  // Worker state and task lifecycle are independent observations. This codec
  // checks representation, never evidence adequacy or lifecycle permission.
}

export function assertKanbanImplementationStartPersisted(content: string, expectedContent: string) {
  const actual = parseKanbanJsonContent(content);
  const expected = parseKanbanJsonContent(expectedContent);
  const expectedStart = expected?.implementationStartedAt;
  if (
    !actual ||
    !expected?.scheduler?.runId ||
    actual.scheduler?.runId !== expected.scheduler.runId ||
    parseImplementationTimestamp(expectedStart) === null ||
    actual.implementationStartedAt !== expectedStart ||
    actual.firstImplementationPivanVersion !== expected.firstImplementationPivanVersion
  ) {
    throw new Error(
      "Implementation-start persistence invariant failed. Startup may already be active; preserve its claim and session and use Resume, never blind retry.",
    );
  }
}

function baseKanbanMetadata(task: TaskSummary, timestamp: string): KanbanMetadata {
  return {
    ...emptyKanbanMetadata(),
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    lastUpdated: toKanbanTimestamp(timestamp),
    currentLane: "Coding",
    substate: "Ready",
    returnCount: 0,
    targetReturnLane: null,
    repositories: [],
    handoffNextAction: DEFAULT_KANBAN_START_NEXT_ACTION,
    handoffResumePrompt: DEFAULT_KANBAN_START_RESUME_PROMPT,
    handoffEvidence: DEFAULT_KANBAN_START_EVIDENCE,
    scheduler: {
      runState: "idle",
      runId: null,
      attempt: 0,
      controller: null,
      taskPath: task.path,
      version: null,
      piSession: null,
      piSessionName: null,
      piSessionPath: null,
      continuationOf: null,
      executionModel: null,
      sessionCostUsd: null,
      started: null,
      lastHeartbeat: null,
      pauseRequested: null,
      stopRequested: null,
      stopReason: null,
      lastOutcome: null,
    },
  };
}

function ensureKanbanMetadata(
  task: TaskSummary,
  existingContent: string | null,
  timestamp: string,
): KanbanMetadata {
  const existing = kanbanMetadataFromTask(task, existingContent);
  if (existingContent || task.kanban) return existing;
  return baseKanbanMetadata(task, timestamp);
}

function appendTraceCheckpoint(existingTraceContent: string, timestamp: string, summary: string) {
  const trimmed = existingTraceContent.trimEnd();
  const checkpoint = `### ${timestamp} — Kanban dispatcher workflow\n\n- ${normalizeSingleLine(summary)}\n`;
  return `${trimmed}\n\n${checkpoint}`;
}

function traceSummaryWithExecutionModel(request: EffectiveSchedulerRequest) {
  const summary = normalizeSingleLine(request.traceSummary);
  const executionModel = normalizeSingleLine(request.executionModel);
  if (!executionModel || /execution model:/i.test(summary)) return summary;
  return `${summary} Execution model: ${executionModel}.`;
}

function normalizedHitlGates(gates: Partial<KanbanStartHitlGates> | null | undefined) {
  return normalizeKanbanStartHitlGates(gates);
}

function laneForRunState(runState: string): KanbanLane {
  if (["queued", "preflight", "starting", "running", "handoff-writing"].includes(runState)) {
    return "Coding";
  }
  if (runState === "succeeded") return "Review/PR";
  if (["blocked", "needs-operator", "failed", "timeout", "cancelled"].includes(runState)) {
    return "Review/PR";
  }
  return "Coding";
}

function substateForRunState(request: EffectiveSchedulerRequest) {
  if (request.terminalSubstate) return request.terminalSubstate;
  if (
    ["queued", "preflight", "starting", "running", "handoff-writing"].includes(request.runState)
  ) {
    return "Running";
  }
  if (["blocked"].includes(request.runState)) return "Blocked";
  if (request.runState === "failed") return "Run failed";
  if (["needs-operator", "timeout", "cancelled"].includes(request.runState)) {
    return "Needs operator";
  }
  if (request.runState === "succeeded") return "Worker settled";
  return "Ready";
}

function recordWorkerObservation(
  metadata: KanbanMetadata,
  task: TaskSummary,
  timestamp: string,
  request: EffectiveSchedulerRequest,
) {
  const previous = metadata.scheduler;
  if (
    previous?.runId &&
    (previous.runId !== request.runId ||
      (request.continuationOf && previous.piSession !== request.piSession))
  ) {
    metadata.historicalExecutionEvidence.push({
      field: "scheduler",
      value: { ...previous },
      reason:
        "Prior worker observation retained before explicit Start/Resume; not an engineering or lifecycle judgment.",
    });
  }
  metadata.scheduler = {
    ...(previous ?? baseKanbanMetadata(task, timestamp).scheduler!),
    runState: request.runState,
    runId: request.runId,
    attempt: request.attempt,
    controller: request.controller,
    taskPath: request.taskPath ?? task.path,
    version: request.version ?? null,
    piSession: request.piSession ?? null,
    piSessionName: request.piSessionName ?? previous?.piSessionName ?? null,
    piSessionPath: request.piSessionPath ?? previous?.piSessionPath ?? null,
    continuationOf: request.continuationOf ?? previous?.continuationOf ?? null,
    executionModel: normalizeSingleLine(request.executionModel) || null,
    started: toKanbanTimestamp(timestamp),
    lastHeartbeat: toKanbanTimestamp(request.lastHeartbeat ?? timestamp),
    pauseRequested: request.pauseRequested ?? previous?.pauseRequested ?? null,
    stopRequested: request.stopRequested ?? previous?.stopRequested ?? null,
    stopReason: normalizeSingleLine(request.stopReason) || null,
    lastOutcome: request.lastOutcome ?? null,
  };
}

export function buildKanbanSchedulerFiles({
  task,
  existingKanbanContent,
  existingTraceContent,
  request,
  timestamp,
}: BuildKanbanSchedulerFilesInput): BuiltKanbanSchedulerFiles {
  if (!KANBAN_SCHEDULER_RUN_STATES.includes(request.runState)) {
    throw new Error("Choose a valid scheduler run state.");
  }
  if (!normalizeSingleLine(request.runId)) throw new Error("Run ID is required.");
  if (!normalizeSingleLine(request.controller)) throw new Error("Controller is required.");
  if (!normalizeSingleLine(request.nextAction)) throw new Error("Next action is required.");
  if (!normalizeSingleLine(request.resumePrompt)) throw new Error("Resume prompt is required.");
  if (!normalizeSingleLine(request.traceSummary)) throw new Error("Trace summary is required.");

  // Report the supplied worker outcome without inferring it from narrative or
  // optional evidence selectors. Lifecycle completion belongs to its own writer.
  const effectiveRequest = request;
  if (
    effectiveRequest.implementationStartedAt !== undefined &&
    effectiveRequest.runState === "running" &&
    parseImplementationTimestamp(effectiveRequest.implementationStartedAt) === null
  ) {
    throw new Error("Implementation-start invariant requires a valid timestamp with timezone.");
  }
  const metadata = ensureKanbanMetadata(task, existingKanbanContent, timestamp);
  metadata.modeType ??= "Dispatcher-managed";
  metadata.autonomyLevel ??= "A3";
  metadata.ownerSession = null;
  metadata.lastUpdated = toKanbanTimestamp(timestamp);
  if (effectiveRequest.hitlGates !== undefined)
    metadata.hitlGates = {
      ...metadata.hitlGates,
      ...normalizedHitlGates(effectiveRequest.hitlGates),
    };
  if (effectiveRequest.runState === "running" && effectiveRequest.firstImplementationPivanVersion) {
    metadata.firstImplementationPivanVersion ??= effectiveRequest.firstImplementationPivanVersion;
  }
  // Worker observations never normalize or replace current operator controls.
  if (effectiveRequest.implementationStartedAt && effectiveRequest.runState === "running") {
    const first =
      metadata.implementationStartedAt ??
      resolveLegacyImplementationStart(
        metadata.transitions,
        Date.parse(effectiveRequest.implementationStartedAt),
      ) ??
      effectiveRequest.implementationStartedAt;
    if (
      parseImplementationTimestamp(first) === null ||
      Date.parse(first) > Date.parse(effectiveRequest.implementationStartedAt)
    ) {
      throw new Error(
        "Implementation-start invariant: preserved first start is invalid or after this launch.",
      );
    }
    metadata.implementationStartedAt = first;
  }
  // Only the explicit launch fact establishes entry. Generic running/resume
  // updates and default Coding metadata are not implementation-start evidence.
  if (
    effectiveRequest.implementationStartedAt &&
    effectiveRequest.runState === "running" &&
    (metadata.scheduler?.runState !== "running" ||
      metadata.scheduler?.runId !== effectiveRequest.runId)
  ) {
    metadata.transitions.push({
      at: toKanbanTimestamp(effectiveRequest.implementationStartedAt),
      phase: "implementation",
      fromLane: metadata.currentLane,
      toLane: "Coding",
      reason: "One-click implementation session started",
    });
  }
  const reaffirmPhase =
    effectiveRequest.runState === "running" &&
    metadata.scheduler?.runId === effectiveRequest.runId &&
    !effectiveRequest.implementationStartedAt &&
    metadata.currentLane !== "Intake";
  recordWorkerObservation(metadata, task, timestamp, effectiveRequest);
  // Resume/heartbeat reaffirms the saved declaration; running is not a lane move.
  const retainCompletedLifecycle =
    metadata.currentLane === "Done" && !effectiveRequest.implementationStartedAt;
  if (!reaffirmPhase && !retainCompletedLifecycle) {
    metadata.currentLane = laneForRunState(effectiveRequest.runState);
    metadata.substate = substateForRunState(effectiveRequest);
  }
  metadata.handoffNextAction = effectiveRequest.nextAction;
  metadata.handoffResumePrompt = effectiveRequest.resumePrompt;
  metadata.handoffEvidence = effectiveRequest.evidence || `Scheduler run ${effectiveRequest.runId}`;

  if (["needs-operator", "failed", "timeout", "blocked"].includes(effectiveRequest.runState)) {
    const evidence = effectiveRequest.evidence || `Scheduler run ${effectiveRequest.runId}`;
    const outcome = effectiveRequest.lastOutcome ?? effectiveRequest.runState;
    metadata.pushback = {
      ...metadata.pushback,
      failedCheck: "Dispatcher workflow outcome",
      observed: outcome,
      expected: "Dispatcher completes within allowed actions or stops at an operator gate.",
      repro: "Review the linked Pi RPC session and trace checkpoint.",
      evidence,
      returnCriteria:
        "Inspect the retained outcome; authorized analysis/repair may continue through exact-session Resume or explicit Start when worker ownership and current controls permit.",
    };
  }

  const kanbanContent = stringifyKanbanMetadata(metadata);
  assertKanbanFinalizationState(kanbanContent);
  if (effectiveRequest.implementationStartedAt && effectiveRequest.runState === "running") {
    assertKanbanImplementationStartPersisted(kanbanContent, kanbanContent);
  }

  return {
    kanbanContent,
    traceContent: appendTraceCheckpoint(
      existingTraceContent,
      timestamp,
      `${traceSummaryWithExecutionModel(effectiveRequest)} Lane/state: ${metadata.currentLane} / ${metadata.substate}. Next action: ${metadata.handoffNextAction}`,
    ),
  };
}
