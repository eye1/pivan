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
import { buildTaskSpecificKanbanPolicy } from "./kanbanAutonomy";
import {
  KANBAN_SCHEDULER_RUN_STATES,
  type BuildKanbanSchedulerFilesInput,
  type BuiltKanbanSchedulerFiles,
  type EffectiveSchedulerRequest,
} from "../domain/schedulerTypes";
import type { KanbanStartHitlGates } from "../domain/startIntent";
import { isRunningPhase, phaseDiagnostic } from "./kanbanPhasePolicy";
import {
  effectiveSchedulerRequest,
  normalizeKanbanStartHitlGates,
  normalizeLabel,
  normalizeSingleLine,
} from "./kanbanSchedulerPolicy";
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

function succeededTerminalHandoffSignal(request: EffectiveSchedulerRequest) {
  return [
    request.evidence,
    request.lastOutcome,
    request.nextAction,
    request.resumePrompt,
    request.traceSummary,
  ]
    .map((value) => normalizeSingleLine(value))
    .filter(Boolean)
    .join("\n");
}

function hasPrUrlOrNoPrRationale(signal: string) {
  return (
    /https:\/\/github\.com\/\S+\/pull\/\d+\b/.test(signal) ||
    /\bPR:\s*N\/A\s*[—-]\s*\S/.test(signal)
  );
}

function assertSucceededTerminalHandoffPrEvidence(request: EffectiveSchedulerRequest) {
  if (request.runState !== "succeeded") return;
  const signal = succeededTerminalHandoffSignal(request);
  if (hasPrUrlOrNoPrRationale(signal)) return;
  throw new Error(
    "Succeeded Kanban terminal handoff evidence must include a GitHub PR URL or `PR: N/A — <reason>`.",
  );
}

export function assertKanbanFinalizationState(kanbanContent: string) {
  const metadata = parseKanbanJsonContent(kanbanContent);
  if (!metadata) {
    throw new Error(
      "Scheduler metadata requires supported schema/evidence/freshness (versions 1, 2, 3).",
    );
  }
  if (metadata.schemaVersion === 3 || metadata.scheduler?.runState !== "succeeded") return;

  const lane = metadata.currentLane;
  const substate = metadata.substate;
  const normalizedSubstate = normalizeLabel(substate ?? "");
  if (lane !== "Review/PR" || normalizedSubstate !== "done evidence pending") {
    throw new Error(
      `Succeeded scheduler handoffs must re-read as Current lane: Review/PR and Substate: Done evidence pending until pivan-harness task-finalize owns Done/Complete; got lane=${lane ?? "missing"}, substate=${substate ?? "missing"}.`,
    );
  }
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
    actual.implementationStartedAt !== expectedStart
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

function applyPolicyExceptionFields(metadata: KanbanMetadata, task: TaskSummary) {
  const exceptions = buildTaskSpecificKanbanPolicy(task.kanban ?? null);
  metadata.allowedActions = exceptions.allowedActions;
  metadata.forbiddenActions = exceptions.forbiddenActions;
  metadata.stopConditions = exceptions.stopConditions;
  metadata.lanePersona = null;
  metadata.timeBudget = null;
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
  if (request.runState === "failed") return "Validation failed";
  if (["needs-operator", "timeout", "cancelled"].includes(request.runState)) {
    return "Needs operator";
  }
  if (request.runState === "succeeded") return "Done evidence pending";
  return "Ready";
}

function preservesRunningPhase(metadata: KanbanMetadata, request: EffectiveSchedulerRequest) {
  return (
    request.runState === "running" &&
    !request.implementationStartedAt &&
    !request.terminalSubstate &&
    metadata.scheduler?.runId === request.runId &&
    isRunningPhase(metadata) &&
    phaseDiagnostic(metadata) === null
  );
}

function resumesSavedPhase(
  metadata: KanbanMetadata,
  request: EffectiveSchedulerRequest,
  intent: BuildKanbanSchedulerFilesInput["intent"],
) {
  return (
    intent === "resume" &&
    request.runState === "running" &&
    !request.implementationStartedAt &&
    !request.terminalSubstate &&
    metadata.scheduler?.runId === request.runId &&
    ["Coding", "QA", "Review/PR", "Integrate"].includes(metadata.currentLane)
  );
}

function schedulerRequestFlags(metadata: KanbanMetadata, request: EffectiveSchedulerRequest) {
  const newLaunch =
    Boolean(request.implementationStartedAt) || metadata.scheduler?.runId !== request.runId;
  return {
    pauseRequested:
      request.pauseRequested ?? (newLaunch ? null : (metadata.scheduler?.pauseRequested ?? null)),
    stopRequested:
      request.stopRequested ?? (newLaunch ? null : (metadata.scheduler?.stopRequested ?? null)),
  };
}

function isExplicitLaunch(
  request: EffectiveSchedulerRequest,
  intent: BuildKanbanSchedulerFilesInput["intent"],
) {
  return (
    intent !== "resume" &&
    request.runState === "running" &&
    Boolean(request.implementationStartedAt)
  );
}

/** First Start alone initializes v3; legacy tuple inference stays in this adapter. */
function applyWorkerPhaseFacts(
  metadata: KanbanMetadata,
  request: EffectiveSchedulerRequest,
  intent: BuildKanbanSchedulerFilesInput["intent"],
) {
  const explicitProfile = metadata.schemaVersion === 3;
  const initializePhase =
    explicitProfile && isExplicitLaunch(request, intent) && metadata.phaseDeclaredAt === null;
  const resumePhase = !explicitProfile && resumesSavedPhase(metadata, request, intent);
  const preservePhase = explicitProfile || resumePhase || preservesRunningPhase(metadata, request);
  if (
    request.implementationStartedAt &&
    request.runState === "running" &&
    (explicitProfile
      ? initializePhase
      : metadata.scheduler?.runState !== "running" || metadata.scheduler?.runId !== request.runId)
  ) {
    metadata.transitions.push({
      at: toKanbanTimestamp(request.implementationStartedAt),
      phase: "implementation",
      fromLane: metadata.currentLane,
      toLane: "Coding",
      reason: "One-click implementation session started",
    });
  }
  if (initializePhase && request.implementationStartedAt) {
    metadata.currentLane = "Coding";
    metadata.substate = "Working";
    metadata.phaseDeclaredAt = toKanbanTimestamp(request.implementationStartedAt);
  } else if (resumePhase) {
    metadata.substate = "Running";
  } else if (!preservePhase) {
    metadata.currentLane = laneForRunState(request.runState);
    metadata.substate = substateForRunState(request);
  }
  return preservePhase;
}

export function buildKanbanSchedulerFiles({
  intent,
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

  const metadata = ensureKanbanMetadata(task, existingKanbanContent, timestamp);
  const explicitProfile = metadata.schemaVersion === 3;
  // V3 records physical outcomes verbatim; prose cannot infer phase or worker state.
  const effectiveRequest = explicitProfile ? request : effectiveSchedulerRequest(request);
  if (
    effectiveRequest.implementationStartedAt !== undefined &&
    effectiveRequest.runState === "running" &&
    parseImplementationTimestamp(effectiveRequest.implementationStartedAt) === null
  ) {
    throw new Error("Implementation-start invariant requires a valid timestamp with timezone.");
  }
  assertSucceededTerminalHandoffPrEvidence(effectiveRequest);
  const previousStarted = metadata.scheduler?.started;
  const explicitLaunch = isExplicitLaunch(effectiveRequest, intent);
  // V3 observations cannot replay stale worker policy or overwrite checkpoint
  // explanations. Only a real explicit Start supplies launch policy.
  if (!explicitProfile || explicitLaunch) {
    metadata.modeType = "Dispatcher-managed";
    metadata.autonomyLevel = "A3";
    metadata.ownerSession = null;
    metadata.hitlGates = normalizedHitlGates(effectiveRequest.hitlGates ?? metadata.hitlGates);
    if (intent !== "resume") applyPolicyExceptionFields(metadata, task);
  }
  metadata.lastUpdated = toKanbanTimestamp(timestamp);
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
  const preservePhase = applyWorkerPhaseFacts(metadata, effectiveRequest, intent);
  metadata.scheduler = {
    ...(metadata.scheduler ?? baseKanbanMetadata(task, timestamp).scheduler!),
    runState: effectiveRequest.runState,
    runId: effectiveRequest.runId,
    attempt: effectiveRequest.attempt,
    controller: effectiveRequest.controller,
    taskPath: effectiveRequest.taskPath ?? task.path,
    version: effectiveRequest.version ?? null,
    piSession: effectiveRequest.piSession ?? null,
    piSessionName: effectiveRequest.piSessionName ?? metadata.scheduler?.piSessionName ?? null,
    piSessionPath: effectiveRequest.piSessionPath ?? metadata.scheduler?.piSessionPath ?? null,
    continuationOf: effectiveRequest.continuationOf ?? metadata.scheduler?.continuationOf ?? null,
    executionModel: normalizeSingleLine(effectiveRequest.executionModel) || null,
    started: preservePhase
      ? (previousStarted ?? toKanbanTimestamp(timestamp))
      : toKanbanTimestamp(timestamp),
    lastHeartbeat: toKanbanTimestamp(effectiveRequest.lastHeartbeat ?? timestamp),
    ...schedulerRequestFlags(metadata, effectiveRequest),
    stopReason: normalizeSingleLine(effectiveRequest.stopReason) || null,
    lastOutcome: effectiveRequest.lastOutcome ?? null,
  };
  if (!explicitProfile || explicitLaunch) {
    metadata.handoffNextAction = effectiveRequest.nextAction;
    metadata.handoffResumePrompt = effectiveRequest.resumePrompt;
    metadata.handoffEvidence =
      effectiveRequest.evidence || `Scheduler run ${effectiveRequest.runId}`;
  }

  if (["needs-operator", "failed", "timeout", "blocked"].includes(effectiveRequest.runState)) {
    const evidence = effectiveRequest.evidence || `Scheduler run ${effectiveRequest.runId}`;
    const outcome = effectiveRequest.lastOutcome ?? effectiveRequest.runState;
    metadata.pushback = {
      failedCheck: "Dispatcher workflow outcome",
      observed: outcome,
      expected: "Dispatcher completes within allowed actions or stops at an operator gate.",
      repro: "Review the linked Pi RPC session and trace checkpoint.",
      evidence,
      returnCriteria: explicitProfile
        ? "Inspect the recorded worker outcome and underlying gate for this task; phase recording needs no recovery ceremony. Actual Stop/Resume and explicit operator continuation remain native operations. Never start a duplicate worker."
        : "Resolve the exact operator gate in the linked conversation. A compatible live worker may use native task-continue; a disconnected worker uses Resume. Remaining gates still apply; never start a duplicate worker.",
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
      traceSummaryWithExecutionModel(effectiveRequest),
    ),
  };
}
