import type { KanbanMetadata, TaskSummary } from "../types";
import {
  DEFAULT_KANBAN_START_EVIDENCE,
  DEFAULT_KANBAN_START_NEXT_ACTION,
  DEFAULT_KANBAN_START_RESUME_PROMPT,
} from "../promptTemplates/kanbanHandoffPrompts";
import { buildTaskSpecificKanbanPolicy } from "./kanbanAutonomy";
import {
  KANBAN_SCHEDULER_RUN_STATES,
  type BuildKanbanSchedulerFilesInput,
  type BuiltKanbanSchedulerFiles,
  type EffectiveSchedulerRequest,
  type KanbanStartHitlGates,
} from "./kanbanSchedulerTypes";
import {
  effectiveSchedulerRequest,
  normalizeKanbanStartHitlGates,
  normalizeLabel,
  normalizeSingleLine,
} from "./kanbanSchedulerPolicy";
import {
  emptyKanbanMetadata,
  firstNonEmpty,
  kanbanMetadataFromTask,
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "./kanbanJson";

function formatSchedulerCostFieldValue(cost: number): number | null {
  if (!Number.isFinite(cost) || cost < 0) return null;
  return Number(cost.toFixed(6));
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
  const costValue = formatSchedulerCostFieldValue(cost);
  if (costValue === null) return existingKanbanContent;
  const metadata = parseKanbanJsonContent(existingKanbanContent);
  if (!metadata?.scheduler || metadata.scheduler.runId !== runId) return existingKanbanContent;
  if (!normalizeSingleLine(metadata.scheduler.piSession).split(/\s+/).includes(rpcSessionId)) {
    return existingKanbanContent;
  }
  metadata.scheduler.sessionCostUsd = costValue;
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
  if (metadata?.scheduler?.runState !== "succeeded") return;

  const lane = metadata.currentLane;
  const substate = metadata.substate;
  const normalizedSubstate = normalizeLabel(substate ?? "");
  if (lane !== "Done" || !["complete", "done"].includes(normalizedSubstate)) {
    throw new Error(
      `Finalized Kanban runs must re-read as Current lane: Done and Substate: Complete/Done; got lane=${lane ?? "missing"}, substate=${substate ?? "missing"}.`,
    );
  }
}

function baseKanbanMetadata(task: TaskSummary, timestamp: string): KanbanMetadata {
  return {
    ...emptyKanbanMetadata(),
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    lastUpdated: timestamp,
    currentLane: "Coding",
    substate: "Ready",
    returnCount: 0,
    targetReturnLane: "none",
    repos: ["pending"],
    baseBranch: "pending",
    featureBranch: "pending",
    pr: "pending",
    prNumber: "pending",
    prUrl: "pending",
    prState: "pending",
    prCi: "pending",
    prTaskLink: "pending",
    deployTarget: "none",
    handoffNextAction: DEFAULT_KANBAN_START_NEXT_ACTION,
    handoffResumePrompt: DEFAULT_KANBAN_START_RESUME_PROMPT,
    handoffEvidence: DEFAULT_KANBAN_START_EVIDENCE,
    scheduler: {
      runState: "idle",
      runId: "none",
      attempt: 0,
      controller: "none",
      taskPath: task.path,
      version: task.latestVersion,
      piSession: "none",
      piSessionName: null,
      piSessionPath: null,
      continuationOf: null,
      executionModel: null,
      sessionCostUsd: null,
      started: "none",
      deadline: "none",
      lastHeartbeat: "none",
      pauseRequested: null,
      stopRequested: null,
      stopReason: null,
      lastOutcome: "none",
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

function laneForRunState(runState: string) {
  if (["queued", "preflight", "starting", "running", "handoff-writing"].includes(runState)) {
    return "Coding";
  }
  if (runState === "succeeded") return "Done";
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
  if (request.runState === "succeeded") return "Complete";
  return "Ready";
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

  const effectiveRequest = effectiveSchedulerRequest(request);
  assertSucceededTerminalHandoffPrEvidence(effectiveRequest);
  const metadata = ensureKanbanMetadata(task, existingKanbanContent, timestamp);
  metadata.modeType = "Dispatcher-managed";
  metadata.autonomyLevel = "A3";
  metadata.ownerSession = null;
  metadata.lastUpdated = timestamp;
  metadata.hitlGates = normalizedHitlGates(effectiveRequest.hitlGates);
  applyPolicyExceptionFields(metadata, task);
  if (metadata.repos.length === 0) metadata.repos = ["pending"];
  metadata.baseBranch = firstNonEmpty(metadata.baseBranch, "pending");
  metadata.featureBranch = firstNonEmpty(metadata.featureBranch, "pending");
  metadata.pr = firstNonEmpty(metadata.pr, "pending");
  metadata.prNumber = firstNonEmpty(metadata.prNumber, "pending");
  metadata.prUrl = firstNonEmpty(metadata.prUrl, "pending");
  metadata.prState = firstNonEmpty(metadata.prState, "pending");
  metadata.prCi = firstNonEmpty(metadata.prCi, "pending");
  metadata.prTaskLink = firstNonEmpty(metadata.prTaskLink, "pending");
  metadata.deployTarget = firstNonEmpty(metadata.deployTarget, "none");
  metadata.scheduler = {
    ...(metadata.scheduler ?? baseKanbanMetadata(task, timestamp).scheduler!),
    runState: effectiveRequest.runState,
    runId: effectiveRequest.runId,
    attempt: effectiveRequest.attempt,
    controller: effectiveRequest.controller,
    taskPath: effectiveRequest.taskPath ?? task.path,
    version: effectiveRequest.version ?? task.latestVersion ?? "none",
    piSession: effectiveRequest.piSession ?? "none",
    piSessionName: effectiveRequest.piSessionName ?? metadata.scheduler?.piSessionName ?? null,
    piSessionPath: effectiveRequest.piSessionPath ?? metadata.scheduler?.piSessionPath ?? null,
    continuationOf: effectiveRequest.continuationOf ?? metadata.scheduler?.continuationOf ?? null,
    executionModel: normalizeSingleLine(effectiveRequest.executionModel) || null,
    started: timestamp,
    deadline: effectiveRequest.deadline ?? "none",
    lastHeartbeat: effectiveRequest.lastHeartbeat ?? timestamp,
    pauseRequested: effectiveRequest.pauseRequested ? "yes" : null,
    stopRequested: effectiveRequest.stopRequested ? "yes" : null,
    stopReason: normalizeSingleLine(effectiveRequest.stopReason) || null,
    lastOutcome: effectiveRequest.lastOutcome ?? "none",
  };
  metadata.currentLane = laneForRunState(effectiveRequest.runState);
  metadata.substate = substateForRunState(effectiveRequest);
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

  return {
    kanbanContent,
    traceContent: appendTraceCheckpoint(
      existingTraceContent,
      timestamp,
      traceSummaryWithExecutionModel(effectiveRequest),
    ),
  };
}
