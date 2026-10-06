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

function structuredHandoffSelected(content: string | null | undefined, task: TaskSummary) {
  if (content === null || content === undefined) return false;
  const raw: unknown = JSON.parse(content);
  if (!raw || typeof raw !== "object") throw new Error("Unsupported terminal readiness selector.");
  const selector = raw as Record<string, unknown>;
  const consumers = [
    "terminal-verifier/1",
    "task-finalizer/1",
    "delegated-merge/1",
    "app-handoff/1",
  ];
  if (
    Object.keys(selector).sort().join(",") !== "consumers,mode,protocol,task,version,workspace" ||
    selector.protocol !== "pivan-terminal-readiness" ||
    selector.version !== 1 ||
    selector.mode !== "structured" ||
    JSON.stringify(selector.consumers) !== JSON.stringify(consumers) ||
    typeof selector.workspace !== "string" ||
    typeof selector.task !== "string" ||
    `${selector.workspace}/${selector.task}` !== task.path
  )
    throw new Error("Unsupported or foreign terminal readiness selector; no legacy fallback.");
  return true;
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
  if (!metadata) throw new Error("Scheduler Kanban content must match schemaVersion 1.");
  if (metadata.scheduler?.runState !== "succeeded") return;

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

export function buildKanbanSchedulerFiles({
  task,
  existingKanbanContent,
  existingTraceContent,
  terminalReadinessContent,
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

  const structured = structuredHandoffSelected(terminalReadinessContent, task);
  // This serializer only records a pre-final handoff. The canonical assessment
  // and finalizer still check provider facts, declarations and independent gates.
  const effectiveRequest = structured ? request : effectiveSchedulerRequest(request);
  if (
    effectiveRequest.implementationStartedAt !== undefined &&
    effectiveRequest.runState === "running" &&
    parseImplementationTimestamp(effectiveRequest.implementationStartedAt) === null
  ) {
    throw new Error("Implementation-start invariant requires a valid timestamp with timezone.");
  }
  if (!structured) assertSucceededTerminalHandoffPrEvidence(effectiveRequest);
  const metadata = ensureKanbanMetadata(task, existingKanbanContent, timestamp);
  metadata.modeType = "Dispatcher-managed";
  metadata.autonomyLevel = "A3";
  metadata.ownerSession = null;
  metadata.lastUpdated = toKanbanTimestamp(timestamp);
  metadata.hitlGates = normalizedHitlGates(effectiveRequest.hitlGates);
  applyPolicyExceptionFields(metadata, task);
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
    started: toKanbanTimestamp(timestamp),
    lastHeartbeat: toKanbanTimestamp(effectiveRequest.lastHeartbeat ?? timestamp),
    pauseRequested: effectiveRequest.pauseRequested || null,
    stopRequested: effectiveRequest.stopRequested || null,
    stopReason: normalizeSingleLine(effectiveRequest.stopReason) || null,
    lastOutcome: effectiveRequest.lastOutcome ?? null,
  };
  // Resume/heartbeat reaffirms the saved declaration; running is not a lane move.
  if (!reaffirmPhase) {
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
      failedCheck: "Dispatcher workflow outcome",
      observed: outcome,
      expected: "Dispatcher completes within allowed actions or stops at an operator gate.",
      repro: "Review the linked Pi RPC session and trace checkpoint.",
      evidence,
      returnCriteria:
        "Operator resolves the blocker and explicitly starts another dispatcher run or transitions the card.",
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
