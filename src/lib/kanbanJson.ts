import type {
  KanbanGuardrail,
  KanbanGuardrailStatus,
  KanbanLane,
  KanbanMetadata,
  KanbanPullRequest,
  KanbanRepository,
  KanbanSchedulerRunState,
  KanbanTransition,
  TaskSummary,
} from "../types";
import { normalizeSingleLine } from "./kanbanSchedulerPolicy";

const KANBAN_KEYS = [
  "schemaVersion",
  "modeType",
  "autonomyLevel",
  "ownerSession",
  "lastUpdated",
  "allowedActions",
  "forbiddenActions",
  "timeBudget",
  "stopConditions",
  "lanePersona",
  "hitlGates",
  "currentLane",
  "substate",
  "returnCount",
  "targetReturnLane",
  "repositories",
  "guardrails",
  "handoffNextAction",
  "handoffResumePrompt",
  "handoffEvidence",
  "transitions",
  "pushback",
  "scheduler",
  "warnings",
  "historicalExecutionEvidence",
] as const;

const REPOSITORY_KEYS = ["name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"];
const PR_KEYS = ["number", "url", "state", "ci", "taskLink"];
const TRANSITION_KEYS = ["at", "phase", "fromLane", "toLane", "reason", "evidence", "nextAction"];
const GUARDRAIL_KEYS = ["label", "checked", "status", "group", "evidence", "reason", "command"];
const PUSHBACK_KEYS = [
  "failedCheck",
  "observed",
  "expected",
  "repro",
  "evidence",
  "returnCriteria",
];
const SCHEDULER_KEYS = [
  "runState",
  "runId",
  "attempt",
  "controller",
  "taskPath",
  "version",
  "piSession",
  "piSessionName",
  "piSessionPath",
  "continuationOf",
  "executionModel",
  "sessionCostUsd",
  "started",
  "deadline",
  "lastHeartbeat",
  "pauseRequested",
  "stopRequested",
  "stopReason",
  "lastOutcome",
];
const HISTORICAL_KEYS = ["field", "value", "reason"];
const HITL_KEYS = ["qaManualSmoke", "reviewPr", "deployRelease"];

const LANES = new Set<KanbanLane>([
  "Intake",
  "Coding",
  "QA",
  "Review/PR",
  "Integrate",
  "Done",
  "Cancelled",
]);
const RUN_STATES = new Set<KanbanSchedulerRunState>([
  "idle",
  "queued",
  "preflight",
  "starting",
  "running",
  "pausing",
  "stopping",
  "handoff-writing",
  "succeeded",
  "needs-operator",
  "failed",
  "blocked",
  "timeout",
  "cancelled",
]);
const GUARDRAIL_STATUSES = new Set<KanbanGuardrailStatus>([
  "not-required",
  "not-started",
  "running",
  "passed",
  "failed",
  "skipped",
  "needs-operator",
]);
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/;
const PR_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/;
const SENTINELS = new Set(["", "none", "n/a", "na", "pending", "not applicable", "unknown"]);

function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${path} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], path: string) {
  const expected = new Set(keys);
  const missing = keys.filter((key) => !(key in value));
  const extra = Object.keys(value).filter((key) => !expected.has(key));
  if (missing.length || extra.length) {
    throw new Error(
      `${path} schema mismatch (missing: ${missing.join(", ") || "none"}; extra: ${extra.join(", ") || "none"}).`,
    );
  }
}

function nullableString(value: unknown, path: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new Error(`${path} must be a string or null.`);
  return value;
}

function typedString(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${path} must be a non-empty string.`);
  return value;
}

function machineValue(value: unknown, path: string): string | null {
  const text = nullableString(value, path);
  if (text !== null && SENTINELS.has(text.trim().toLowerCase())) {
    throw new Error(`${path} must use null instead of a prose sentinel.`);
  }
  return text;
}

function timestamp(value: unknown, path: string): string | null {
  const text = nullableString(value, path);
  if (text !== null && !TIMESTAMP.test(text)) {
    throw new Error(`${path} must be an ISO-8601 timestamp with timezone.`);
  }
  return text;
}

export function toKanbanTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  if (TIMESTAMP.test(value)) return value;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) {
    return `${value.replace(" ", "T")}:00Z`;
  }
  throw new Error(`Cannot convert Kanban timestamp: ${value}`);
}

function strings(value: unknown, path: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`${path} must be an array of strings.`);
  }
  return [...value];
}

function pullRequest(value: unknown, path: string): KanbanPullRequest {
  const item = record(value, path);
  exactKeys(item, PR_KEYS, path);
  const number = item.number;
  if (number !== null && (!Number.isInteger(number) || Number(number) < 1)) {
    throw new Error(`${path}.number must be a positive integer or null.`);
  }
  const url = nullableString(item.url, `${path}.url`);
  if (url !== null && !PR_URL.test(url))
    throw new Error(`${path}.url must be a canonical GitHub PR URL.`);
  return {
    number: number === null ? null : Number(number),
    url,
    state: nullableString(item.state, `${path}.state`),
    ci: nullableString(item.ci, `${path}.ci`),
    taskLink: nullableString(item.taskLink, `${path}.taskLink`),
  };
}

function repository(value: unknown, path: string): KanbanRepository {
  const item = record(value, path);
  exactKeys(item, REPOSITORY_KEYS, path);
  if (!Array.isArray(item.pullRequests)) throw new Error(`${path}.pullRequests must be an array.`);
  return {
    name: typedString(item.name, `${path}.name`),
    baseBranch: machineValue(item.baseBranch, `${path}.baseBranch`),
    featureBranch: machineValue(item.featureBranch, `${path}.featureBranch`),
    deployTarget: machineValue(item.deployTarget, `${path}.deployTarget`),
    pullRequests: item.pullRequests.map((pr, index) =>
      pullRequest(pr, `${path}.pullRequests[${index}]`),
    ),
  };
}

function guardrail(value: unknown, path: string): KanbanGuardrail {
  const item = record(value, path);
  exactKeys(item, GUARDRAIL_KEYS, path);
  const status = nullableString(item.status, `${path}.status`);
  if (status !== null && !GUARDRAIL_STATUSES.has(status as KanbanGuardrailStatus)) {
    throw new Error(`${path}.status is not a supported guardrail status.`);
  }
  if (typeof item.checked !== "boolean") throw new Error(`${path}.checked must be boolean.`);
  return {
    label: typedString(item.label, `${path}.label`),
    checked: item.checked,
    status: status as KanbanGuardrailStatus | null,
    group: nullableString(item.group, `${path}.group`),
    evidence: nullableString(item.evidence, `${path}.evidence`),
    reason: nullableString(item.reason, `${path}.reason`),
    command: nullableString(item.command, `${path}.command`),
  };
}

function transition(value: unknown, path: string): KanbanTransition {
  const item = record(value, path);
  const allowed = new Set<string>(TRANSITION_KEYS);
  const extra = Object.keys(item).filter((key) => !allowed.has(key));
  if (extra.length) {
    throw new Error(`${path} schema mismatch (extra: ${extra.join(", ")}).`);
  }
  return {
    at: timestamp(item.at ?? null, `${path}.at`),
    phase: nullableString(item.phase ?? null, `${path}.phase`),
    fromLane: nullableString(item.fromLane ?? null, `${path}.fromLane`),
    toLane: nullableString(item.toLane ?? null, `${path}.toLane`),
    reason: nullableString(item.reason ?? null, `${path}.reason`),
    evidence: nullableString(item.evidence ?? null, `${path}.evidence`),
    nextAction: nullableString(item.nextAction ?? null, `${path}.nextAction`),
  };
}

function validateKanbanMetadata(value: unknown): KanbanMetadata {
  const item = record(value, "kanban.json");
  exactKeys(item, KANBAN_KEYS, "kanban.json");
  if (item.schemaVersion !== 1) throw new Error("kanban.json schemaVersion must be 1.");
  if (!LANES.has(item.currentLane as KanbanLane))
    throw new Error("kanban.json currentLane is invalid.");
  if (typeof item.substate !== "string" || !item.substate.trim())
    throw new Error("kanban.json substate must be non-empty.");
  if (
    item.returnCount !== null &&
    (!Number.isInteger(item.returnCount) || Number(item.returnCount) < 0)
  ) {
    throw new Error("kanban.json returnCount must be a non-negative integer or null.");
  }
  if (!Array.isArray(item.repositories))
    throw new Error("kanban.json repositories must be an array.");
  if (!Array.isArray(item.guardrails)) throw new Error("kanban.json guardrails must be an array.");
  if (!Array.isArray(item.transitions))
    throw new Error("kanban.json transitions must be an array.");
  if (!Array.isArray(item.historicalExecutionEvidence))
    throw new Error("kanban.json historicalExecutionEvidence must be an array.");

  const hitl = item.hitlGates === null ? null : record(item.hitlGates, "kanban.json.hitlGates");
  const normalizedHitl: Record<string, unknown> | null = hitl
    ? { deployRelease: false, ...hitl }
    : null;
  if (normalizedHitl) {
    exactKeys(normalizedHitl, HITL_KEYS, "kanban.json.hitlGates");
    if (
      typeof normalizedHitl.qaManualSmoke !== "boolean" ||
      typeof normalizedHitl.reviewPr !== "boolean" ||
      typeof normalizedHitl.deployRelease !== "boolean"
    ) {
      throw new Error("kanban.json hitlGates values must be boolean.");
    }
  }

  const pushback = item.pushback === null ? null : record(item.pushback, "kanban.json.pushback");
  if (pushback) exactKeys(pushback, PUSHBACK_KEYS, "kanban.json.pushback");

  const scheduler =
    item.scheduler === null ? null : record(item.scheduler, "kanban.json.scheduler");
  if (scheduler) {
    exactKeys(scheduler, SCHEDULER_KEYS, "kanban.json.scheduler");
    const runState = nullableString(scheduler.runState, "kanban.json.scheduler.runState");
    if (runState !== null && !RUN_STATES.has(runState as KanbanSchedulerRunState)) {
      throw new Error("kanban.json scheduler.runState is invalid.");
    }
    if (
      scheduler.attempt !== null &&
      (!Number.isInteger(scheduler.attempt) || Number(scheduler.attempt) < 0)
    ) {
      throw new Error("kanban.json scheduler.attempt must be a non-negative integer or null.");
    }
    if (
      scheduler.sessionCostUsd !== null &&
      (typeof scheduler.sessionCostUsd !== "number" ||
        !Number.isFinite(scheduler.sessionCostUsd) ||
        scheduler.sessionCostUsd < 0)
    ) {
      throw new Error(
        "kanban.json scheduler.sessionCostUsd must be a non-negative number or null.",
      );
    }
    for (const key of ["pauseRequested", "stopRequested"] as const) {
      if (scheduler[key] !== null && typeof scheduler[key] !== "boolean") {
        throw new Error(`kanban.json scheduler.${key} must be boolean or null.`);
      }
    }
  }

  const historical = item.historicalExecutionEvidence.map((entry, index) => {
    const evidence = record(entry, `kanban.json.historicalExecutionEvidence[${index}]`);
    exactKeys(evidence, HISTORICAL_KEYS, `kanban.json.historicalExecutionEvidence[${index}]`);
    return {
      field: typedString(evidence.field, `kanban.json.historicalExecutionEvidence[${index}].field`),
      value: evidence.value,
      reason: typedString(
        evidence.reason,
        `kanban.json.historicalExecutionEvidence[${index}].reason`,
      ),
    };
  });

  return {
    schemaVersion: 1,
    modeType: nullableString(item.modeType, "kanban.json.modeType"),
    autonomyLevel: nullableString(item.autonomyLevel, "kanban.json.autonomyLevel"),
    ownerSession: nullableString(item.ownerSession, "kanban.json.ownerSession"),
    lastUpdated: timestamp(item.lastUpdated, "kanban.json.lastUpdated"),
    allowedActions: strings(item.allowedActions, "kanban.json.allowedActions"),
    forbiddenActions: strings(item.forbiddenActions, "kanban.json.forbiddenActions"),
    timeBudget: nullableString(item.timeBudget, "kanban.json.timeBudget"),
    stopConditions: strings(item.stopConditions, "kanban.json.stopConditions"),
    lanePersona: nullableString(item.lanePersona, "kanban.json.lanePersona"),
    hitlGates: normalizedHitl
      ? {
          qaManualSmoke: normalizedHitl.qaManualSmoke as boolean,
          reviewPr: normalizedHitl.reviewPr as boolean,
          deployRelease: normalizedHitl.deployRelease as boolean,
        }
      : null,
    currentLane: item.currentLane as KanbanLane,
    substate: item.substate,
    returnCount: item.returnCount === null ? null : Number(item.returnCount),
    targetReturnLane: machineValue(item.targetReturnLane, "kanban.json.targetReturnLane"),
    repositories: item.repositories.map((repo, index) =>
      repository(repo, `kanban.json.repositories[${index}]`),
    ),
    guardrails: item.guardrails.map((entry, index) =>
      guardrail(entry, `kanban.json.guardrails[${index}]`),
    ),
    handoffNextAction: nullableString(item.handoffNextAction, "kanban.json.handoffNextAction"),
    handoffResumePrompt: nullableString(
      item.handoffResumePrompt,
      "kanban.json.handoffResumePrompt",
    ),
    handoffEvidence: nullableString(item.handoffEvidence, "kanban.json.handoffEvidence"),
    transitions: item.transitions.map((entry, index) =>
      transition(entry, `kanban.json.transitions[${index}]`),
    ),
    pushback: pushback
      ? {
          failedCheck: nullableString(pushback.failedCheck, "kanban.json.pushback.failedCheck"),
          observed: nullableString(pushback.observed, "kanban.json.pushback.observed"),
          expected: nullableString(pushback.expected, "kanban.json.pushback.expected"),
          repro: nullableString(pushback.repro, "kanban.json.pushback.repro"),
          evidence: nullableString(pushback.evidence, "kanban.json.pushback.evidence"),
          returnCriteria: nullableString(
            pushback.returnCriteria,
            "kanban.json.pushback.returnCriteria",
          ),
        }
      : null,
    scheduler: scheduler
      ? {
          runState: nullableString(
            scheduler.runState,
            "kanban.json.scheduler.runState",
          ) as KanbanSchedulerRunState | null,
          runId: machineValue(scheduler.runId, "kanban.json.scheduler.runId"),
          attempt: scheduler.attempt === null ? null : Number(scheduler.attempt),
          controller: machineValue(scheduler.controller, "kanban.json.scheduler.controller"),
          taskPath: machineValue(scheduler.taskPath, "kanban.json.scheduler.taskPath"),
          version: machineValue(scheduler.version, "kanban.json.scheduler.version"),
          piSession: machineValue(scheduler.piSession, "kanban.json.scheduler.piSession"),
          piSessionName: machineValue(
            scheduler.piSessionName,
            "kanban.json.scheduler.piSessionName",
          ),
          piSessionPath: machineValue(
            scheduler.piSessionPath,
            "kanban.json.scheduler.piSessionPath",
          ),
          continuationOf: machineValue(
            scheduler.continuationOf,
            "kanban.json.scheduler.continuationOf",
          ),
          executionModel: machineValue(
            scheduler.executionModel,
            "kanban.json.scheduler.executionModel",
          ),
          sessionCostUsd:
            scheduler.sessionCostUsd === null ? null : Number(scheduler.sessionCostUsd),
          started: timestamp(scheduler.started, "kanban.json.scheduler.started"),
          deadline: timestamp(scheduler.deadline, "kanban.json.scheduler.deadline"),
          lastHeartbeat: timestamp(scheduler.lastHeartbeat, "kanban.json.scheduler.lastHeartbeat"),
          pauseRequested: scheduler.pauseRequested as boolean | null,
          stopRequested: scheduler.stopRequested as boolean | null,
          stopReason: nullableString(scheduler.stopReason, "kanban.json.scheduler.stopReason"),
          lastOutcome: nullableString(scheduler.lastOutcome, "kanban.json.scheduler.lastOutcome"),
        }
      : null,
    warnings: strings(item.warnings, "kanban.json.warnings"),
    historicalExecutionEvidence: historical,
  };
}

export function emptyKanbanMetadata(): KanbanMetadata {
  return {
    schemaVersion: 1,
    modeType: null,
    autonomyLevel: null,
    ownerSession: null,
    lastUpdated: null,
    allowedActions: [],
    forbiddenActions: [],
    timeBudget: null,
    stopConditions: [],
    lanePersona: null,
    hitlGates: null,
    currentLane: "Coding",
    substate: "Ready",
    returnCount: null,
    targetReturnLane: null,
    repositories: [],
    guardrails: [],
    handoffNextAction: null,
    handoffResumePrompt: null,
    handoffEvidence: null,
    transitions: [],
    pushback: null,
    scheduler: null,
    warnings: [],
    historicalExecutionEvidence: [],
  };
}

export function parseKanbanJsonContent(content: string | null | undefined): KanbanMetadata | null {
  const trimmed = content?.trim();
  if (!trimmed) return null;
  try {
    return validateKanbanMetadata(JSON.parse(trimmed));
  } catch {
    return null;
  }
}

export function stringifyKanbanMetadata(metadata: KanbanMetadata): string {
  return `${JSON.stringify(validateKanbanMetadata(metadata), null, 2)}\n`;
}

export function kanbanMetadataFromTask(
  task: TaskSummary,
  existingContent: string | null,
): KanbanMetadata {
  if (existingContent) {
    const parsed = parseKanbanJsonContent(existingContent);
    if (!parsed)
      throw new Error(
        "kanban.json is not valid schemaVersion 1; run pivan-harness kanban-json-validate before updating it.",
      );
    return parsed;
  }
  return validateKanbanMetadata(task.kanban ?? emptyKanbanMetadata());
}

export function firstNonEmpty(...values: Array<string | null | undefined>) {
  return values.map((value) => normalizeSingleLine(value)).find(Boolean) ?? "";
}
