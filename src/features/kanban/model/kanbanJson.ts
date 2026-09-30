import type { KanbanTask as TaskSummary } from "../domain/runContract";
import { isCanonicalTaskId } from "../../../lib/taskIdentity";
import { parseImplementationTimestamp } from "./kanbanImplementationTimestamp";
import type {
  LocalValidation,
  LocalCheckDefinition,
  LocalCheckObservation,
  KanbanGuardrail,
  KanbanGuardrailStatus,
  KanbanLane,
  KanbanMetadata,
  KanbanPullRequest,
  KanbanRepository,
  KanbanSchedulerRunState,
  KanbanTransition,
  KanbanRemoteCi,
  KanbanRemoteCiCheck,
  KanbanRemoteCiObservation,
  KanbanRemoteCiRepository,
  KanbanRemoteCiWorkflow,
} from "../../../shared/kanban";
const REQUIRED_KANBAN_KEYS = [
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
const OPTIONAL_KANBAN_KEYS = [
  "planningSessionCostUsd",
  "remoteCi",
  "implementationStartedAt",
  "successor",
  "localValidation",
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
  "lastHeartbeat",
  "pauseRequested",
  "stopRequested",
  "stopReason",
  "lastOutcome",
];
const HISTORICAL_KEYS = ["field", "value", "reason"];
const REMOTE_CI_KEYS = ["activeRequests", "runHistory"];
const REMOTE_CI_REPOSITORY_KEYS = ["label", "owner", "name"];
const REMOTE_CI_WORKFLOW_KEYS = ["name", "path", "id"];
const REMOTE_CI_CHECK_KEYS = ["name", "status", "conclusion", "detailsUrl"];
const REMOTE_CI_OBSERVATION_KEYS = [
  "runId",
  "runUrl",
  "branch",
  "headSha",
  "status",
  "conclusion",
  "observedAt",
  "error",
  "checks",
];
const REMOTE_CI_PULL_REQUEST_KEYS = ["number", "url"];
const REMOTE_CI_REQUEST_KEYS = [
  "requestId",
  "epicId",
  "epicPath",
  "taskId",
  "taskPath",
  "repository",
  "kind",
  "workflow",
  "requiredChecks",
  "targetBranch",
  "targetRef",
  "requiredSha",
  "pullRequest",
  "registeredAt",
  "state",
  "lastObservation",
];
const REMOTE_CI_HISTORY_KEYS = [
  "runId",
  "attempt",
  "runUrl",
  "repository",
  "workflow",
  "branch",
  "headSha",
  "status",
  "conclusion",
  "observedAt",
  "requestIds",
  "epicId",
  "taskId",
  "checks",
];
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
  if (path.endsWith(".taskId") && !isCanonicalTaskId(value))
    throw new Error(`${path}: task ID migration required; use T0001–T9999.`);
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

function implementationTimestamp(value: unknown): string | null {
  const at = timestamp(value, "kanban.json.implementationStartedAt");
  if (at !== null && parseImplementationTimestamp(at) === null) {
    throw new Error("kanban.json.implementationStartedAt must be a valid calendar instant.");
  }
  return at;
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

function remoteCiRepository(value: unknown, path: string): KanbanRemoteCiRepository {
  const item = record(value, path);
  exactKeys(item, REMOTE_CI_REPOSITORY_KEYS, path);
  return {
    label: nullableString(item.label, `${path}.label`),
    owner: typedString(item.owner, `${path}.owner`),
    name: typedString(item.name, `${path}.name`),
  };
}

function remoteCiWorkflow(value: unknown, path: string): KanbanRemoteCiWorkflow {
  const item = record(value, path);
  exactKeys(item, REMOTE_CI_WORKFLOW_KEYS, path);
  return {
    name: nullableString(item.name, `${path}.name`),
    path: nullableString(item.path, `${path}.path`),
    id: nullableString(item.id, `${path}.id`),
  };
}

function remoteCiCheck(value: unknown, path: string): KanbanRemoteCiCheck {
  const item = record(value, path);
  exactKeys(item, REMOTE_CI_CHECK_KEYS, path);
  return {
    name: typedString(item.name, `${path}.name`),
    status: nullableString(item.status, `${path}.status`),
    conclusion: nullableString(item.conclusion, `${path}.conclusion`),
    detailsUrl: nullableString(item.detailsUrl, `${path}.detailsUrl`),
  };
}

function nonNegativeFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${path} must be a non-negative number.`);
  }
  return Number(value);
}

function nullableNumber(value: unknown, path: string): number | null {
  if (value === null) return null;
  if (!Number.isInteger(value) || Number(value) < 0) {
    throw new Error(`${path} must be a non-negative integer or null.`);
  }
  return Number(value);
}

function remoteCiObservation(value: unknown, path: string): KanbanRemoteCiObservation {
  const item = record(value, path);
  exactKeys(item, REMOTE_CI_OBSERVATION_KEYS, path);
  if (!Array.isArray(item.checks)) throw new Error(`${path}.checks must be an array.`);
  return {
    runId: nullableNumber(item.runId, `${path}.runId`),
    runUrl: nullableString(item.runUrl, `${path}.runUrl`),
    branch: nullableString(item.branch, `${path}.branch`),
    headSha: nullableString(item.headSha, `${path}.headSha`),
    status: nullableString(item.status, `${path}.status`),
    conclusion: nullableString(item.conclusion, `${path}.conclusion`),
    observedAt: timestamp(item.observedAt, `${path}.observedAt`),
    error: nullableString(item.error, `${path}.error`),
    checks: item.checks.map((check, index) => remoteCiCheck(check, `${path}.checks[${index}]`)),
  };
}

function remoteCi(value: unknown, path = "kanban.json.remoteCi"): KanbanRemoteCi {
  const item = record(value, path);
  exactKeys(item, REMOTE_CI_KEYS, path);
  if (!Array.isArray(item.activeRequests))
    throw new Error(`${path}.activeRequests must be an array.`);
  if (!Array.isArray(item.runHistory)) throw new Error(`${path}.runHistory must be an array.`);
  const activeRequests = item.activeRequests.map((entry, index) => {
    const request = record(entry, `${path}.activeRequests[${index}]`);
    exactKeys(request, REMOTE_CI_REQUEST_KEYS, `${path}.activeRequests[${index}]`);
    if (!Array.isArray(request.requiredChecks))
      throw new Error(`${path}.activeRequests[${index}].requiredChecks must be an array.`);
    const pullRequest =
      request.pullRequest === null
        ? null
        : record(request.pullRequest, `${path}.activeRequests[${index}].pullRequest`);
    if (pullRequest)
      exactKeys(
        pullRequest,
        REMOTE_CI_PULL_REQUEST_KEYS,
        `${path}.activeRequests[${index}].pullRequest`,
      );
    if (request.kind !== "feature" && request.kind !== "base")
      throw new Error(`${path}.activeRequests[${index}].kind is invalid.`);
    if (!["pending", "merge-pending", "failed", "unavailable"].includes(String(request.state)))
      throw new Error(`${path}.activeRequests[${index}].state is invalid.`);
    return {
      requestId: typedString(request.requestId, `${path}.activeRequests[${index}].requestId`),
      epicId: typedString(request.epicId, `${path}.activeRequests[${index}].epicId`),
      epicPath: typedString(request.epicPath, `${path}.activeRequests[${index}].epicPath`),
      taskId: typedString(request.taskId, `${path}.activeRequests[${index}].taskId`),
      taskPath: typedString(request.taskPath, `${path}.activeRequests[${index}].taskPath`),
      repository: remoteCiRepository(
        request.repository,
        `${path}.activeRequests[${index}].repository`,
      ),
      kind: request.kind as "feature" | "base",
      workflow: remoteCiWorkflow(request.workflow, `${path}.activeRequests[${index}].workflow`),
      requiredChecks: strings(
        request.requiredChecks,
        `${path}.activeRequests[${index}].requiredChecks`,
      ),
      targetBranch: nullableString(
        request.targetBranch,
        `${path}.activeRequests[${index}].targetBranch`,
      ),
      targetRef: typedString(request.targetRef, `${path}.activeRequests[${index}].targetRef`),
      requiredSha: typedString(request.requiredSha, `${path}.activeRequests[${index}].requiredSha`),
      pullRequest: pullRequest
        ? {
            number: pullRequest.number === null ? null : Number(pullRequest.number),
            url: nullableString(
              pullRequest.url,
              `${path}.activeRequests[${index}].pullRequest.url`,
            ),
          }
        : null,
      registeredAt:
        timestamp(request.registeredAt, `${path}.activeRequests[${index}].registeredAt`) ?? "",
      state: request.state as "pending" | "merge-pending" | "failed" | "unavailable",
      lastObservation:
        request.lastObservation === null
          ? null
          : remoteCiObservation(
              request.lastObservation,
              `${path}.activeRequests[${index}].lastObservation`,
            ),
    };
  });
  const runHistory = item.runHistory.map((entry, index) => {
    const history = record(entry, `${path}.runHistory[${index}]`);
    exactKeys(
      history,
      history.coverage === undefined
        ? REMOTE_CI_HISTORY_KEYS
        : [...REMOTE_CI_HISTORY_KEYS, "coverage"],
      `${path}.runHistory[${index}]`,
    );
    let coverage;
    if (history.coverage !== undefined) {
      const receipt = record(history.coverage, `${path}.runHistory[${index}].coverage`);
      const coverageKeys = ["version", "requiredSha", "createdAt", "requiredChecks"];
      exactKeys(
        receipt,
        receipt.merge === undefined ? coverageKeys : [...coverageKeys, "merge"],
        "coverage",
      );
      let merge;
      if (receipt.merge !== undefined) {
        const value = record(receipt.merge, "coverage.merge");
        exactKeys(
          value,
          ["featureRequestId", "featureSha", "featureBranch", "mergeSha", "prUrl"],
          "coverage.merge",
        );
        merge = {
          featureRequestId: typedString(value.featureRequestId, "coverage.merge.featureRequestId"),
          featureSha: typedString(value.featureSha, "coverage.merge.featureSha"),
          featureBranch: typedString(value.featureBranch, "coverage.merge.featureBranch"),
          mergeSha: typedString(value.mergeSha, "coverage.merge.mergeSha"),
          prUrl: typedString(value.prUrl, "coverage.merge.prUrl"),
        };
      }
      if (receipt.version !== 1) throw new Error("Unsupported remote CI coverage receipt.");
      const createdAt = timestamp(receipt.createdAt, "coverage.createdAt");
      if (!createdAt) throw new Error("Coverage requires provider creation time.");
      coverage = {
        version: 1 as const,
        ...(merge ? { merge } : {}),
        requiredSha: typedString(receipt.requiredSha, "coverage.requiredSha"),
        createdAt,
        requiredChecks: strings(receipt.requiredChecks, "coverage.requiredChecks"),
      };
    }
    if (!Array.isArray(history.requestIds))
      throw new Error(`${path}.runHistory[${index}].requestIds must be an array.`);
    if (!Array.isArray(history.checks))
      throw new Error(`${path}.runHistory[${index}].checks must be an array.`);
    return {
      ...(coverage ? { coverage } : {}),
      runId: nullableNumber(history.runId, `${path}.runHistory[${index}].runId`),
      attempt: nullableNumber(history.attempt, `${path}.runHistory[${index}].attempt`),
      runUrl: nullableString(history.runUrl, `${path}.runHistory[${index}].runUrl`),
      repository: remoteCiRepository(history.repository, `${path}.runHistory[${index}].repository`),
      workflow: remoteCiWorkflow(history.workflow, `${path}.runHistory[${index}].workflow`),
      branch: nullableString(history.branch, `${path}.runHistory[${index}].branch`),
      headSha: nullableString(history.headSha, `${path}.runHistory[${index}].headSha`),
      status: nullableString(history.status, `${path}.runHistory[${index}].status`),
      conclusion: nullableString(history.conclusion, `${path}.runHistory[${index}].conclusion`),
      observedAt: timestamp(history.observedAt, `${path}.runHistory[${index}].observedAt`) ?? "",
      requestIds: strings(history.requestIds, `${path}.runHistory[${index}].requestIds`),
      epicId: typedString(history.epicId, `${path}.runHistory[${index}].epicId`),
      taskId: typedString(history.taskId, `${path}.runHistory[${index}].taskId`),
      checks: history.checks.map((check, checkIndex) =>
        remoteCiCheck(check, `${path}.runHistory[${index}].checks[${checkIndex}]`),
      ),
    };
  });
  return { activeRequests, runHistory };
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

function successorReference(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.trim() !== value ||
    value.includes("/T0000-") ||
    !/^epics\/E[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*\/T[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  )
    throw new Error("kanban.json.successor must be a canonical workspace-relative task path.");
  return value;
}

function validateKanbanMetadata(value: unknown): KanbanMetadata {
  const item = record(value, "kanban.json");
  const missingTopLevel = (REQUIRED_KANBAN_KEYS as readonly string[]).filter(
    (key) => !(key in item),
  );
  const topLevelExtra = Object.keys(item).filter(
    (key) =>
      !(REQUIRED_KANBAN_KEYS as readonly string[]).includes(key) &&
      !(OPTIONAL_KANBAN_KEYS as readonly string[]).includes(key),
  );
  if (missingTopLevel.length || topLevelExtra.length) {
    throw new Error(
      `kanban.json schema mismatch (missing: ${missingTopLevel.join(", ") || "none"}; extra: ${topLevelExtra.join(", ") || "none"}).`,
    );
  }
  if (item.schemaVersion !== 1 && item.schemaVersion !== 2)
    throw new Error("Unsupported Kanban schema; coordinated app/runtime adoption required.");
  if (item.schemaVersion === 1 && item.localValidation !== undefined)
    throw new Error("localValidation requires schemaVersion 2.");
  const validation = item.schemaVersion === 2 ? localValidation(item.localValidation) : undefined;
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
    // Legacy task deadlines are inert input, never part of the active read/write model.
    const currentScheduler = { ...scheduler };
    delete currentScheduler.deadline;
    exactKeys(currentScheduler, SCHEDULER_KEYS, "kanban.json.scheduler");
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
    schemaVersion: item.schemaVersion,
    ...(validation === undefined ? {} : { localValidation: validation }),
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
          lastHeartbeat: timestamp(scheduler.lastHeartbeat, "kanban.json.scheduler.lastHeartbeat"),
          pauseRequested: scheduler.pauseRequested as boolean | null,
          stopRequested: scheduler.stopRequested as boolean | null,
          stopReason: nullableString(scheduler.stopReason, "kanban.json.scheduler.stopReason"),
          lastOutcome: nullableString(scheduler.lastOutcome, "kanban.json.scheduler.lastOutcome"),
        }
      : null,
    warnings: strings(item.warnings, "kanban.json.warnings"),
    historicalExecutionEvidence: historical,
    ...(item.implementationStartedAt === undefined
      ? {}
      : { implementationStartedAt: implementationTimestamp(item.implementationStartedAt) }),
    ...(item.successor === undefined ? {} : { successor: successorReference(item.successor) }),
    ...(item.planningSessionCostUsd === undefined
      ? {}
      : {
          planningSessionCostUsd:
            item.planningSessionCostUsd === null
              ? null
              : nonNegativeFiniteNumber(
                  item.planningSessionCostUsd,
                  "kanban.json.planningSessionCostUsd",
                ),
        }),
    ...(item.remoteCi === undefined ? {} : { remoteCi: remoteCi(item.remoteCi) }),
  };
}

function localValidation(value: unknown): LocalValidation {
  const journal = record(value, "localValidation");
  exactKeys(
    journal,
    [
      "version",
      "legacyFailure",
      "requirements",
      "observations",
      ...(journal.exceptions === undefined ? [] : ["exceptions"]),
    ],
    "localValidation",
  );
  const digest = (v: unknown, size: number) =>
    typeof v === "string" && new RegExp(`^[a-fA-F0-9]{${size}}$`).test(v);
  if (
    journal.version !== 1 ||
    (journal.legacyFailure !== null && !digest(journal.legacyFailure, 64)) ||
    !Array.isArray(journal.requirements) ||
    journal.requirements.length > 64 ||
    !Array.isArray(journal.observations) ||
    journal.observations.length > 1024
  )
    throw new Error("Invalid or unsupported local validation journal.");
  const ids = new Set<string>();
  const requirements = journal.requirements.map((raw): LocalCheckDefinition => {
    const r = record(raw, "check definition");
    exactKeys(r, ["id", "kind", "repository", "argv"], "check definition");
    if (
      typeof r.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(r.id) ||
      ids.has(r.id) ||
      typeof r.repository !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(r.repository) ||
      !["focused", "final-validation", "smoke"].includes(String(r.kind)) ||
      !Array.isArray(r.argv) ||
      !r.argv.length ||
      r.argv.length > 64 ||
      r.argv.some(
        (a: unknown) => typeof a !== "string" || !a || a.length > 4096 || a.includes("\u0000"),
      )
    )
      throw new Error("Invalid or duplicate local check definition.");
    ids.add(r.id);
    return {
      id: r.id,
      kind: r.kind as LocalCheckDefinition["kind"],
      repository: r.repository,
      argv: r.argv as string[],
    };
  });
  const observations = journal.observations.map((raw): LocalCheckObservation => {
    const o = record(raw, "check observation");
    exactKeys(
      o,
      [
        "requestId",
        "requirementId",
        "taskPath",
        "runId",
        "rpcSessionId",
        "sessionPath",
        "worktree",
        "revision",
        "logPath",
        "observedAt",
        "failureGeneration",
        "outcome",
        "provenance",
        "supersedesLegacy",
      ],
      "check observation",
    );
    if (
      !digest(o.requestId, 64) ||
      !digest(o.revision, 40) ||
      !ids.has(String(o.requirementId)) ||
      !Number.isSafeInteger(o.failureGeneration) ||
      Number(o.failureGeneration) < 0 ||
      !["incomplete", "failed", "passed"].includes(String(o.outcome)) ||
      !["native-execution", "worker-report"].includes(String(o.provenance)) ||
      (o.supersedesLegacy !== null && o.supersedesLegacy !== journal.legacyFailure) ||
      typeof o.observedAt !== "string" ||
      !Number.isFinite(Date.parse(o.observedAt))
    )
      throw new Error("Invalid local check observation.");
    for (const key of ["taskPath", "runId", "rpcSessionId", "sessionPath", "worktree", "logPath"]) {
      const v = o[key];
      if (typeof v !== "string" || !v || v.length > 4096 || v.includes("\u0000"))
        throw new Error("Invalid local check provenance binding.");
    }
    return o as LocalCheckObservation;
  });
  const exceptions = (journal.exceptions ?? []) as unknown;
  if (!Array.isArray(exceptions) || exceptions.length > 64)
    throw new Error("Invalid local validation exceptions.");
  const parsedExceptions = exceptions.map((raw) => {
    const exception = record(raw, "local validation exception");
    exactKeys(
      exception,
      [
        "version",
        "id",
        "kind",
        "repository",
        "requirementId",
        "revision",
        "reason",
        "failedObservation",
        "operatorApproval",
        "supportingEvidence",
        "allowedScopes",
      ],
      "local validation exception",
    );
    const approval = record(exception.operatorApproval, "local validation exception approval");
    exactKeys(approval, ["source", "summary", "recordedAt"], "local validation exception approval");
    const evidence = exception.supportingEvidence;
    const scopes = exception.allowedScopes;
    if (
      exception.version !== 1 ||
      exception.kind !== "operator-approved-final-validation-exception" ||
      typeof exception.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(exception.id) ||
      typeof exception.repository !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(exception.repository) ||
      typeof exception.requirementId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(exception.requirementId) ||
      !digest(exception.revision, 40) ||
      exception.reason !== "deterministic-validation-environment-failure" ||
      !digest(exception.failedObservation, 64) ||
      !["operator-message", "task-state", "trace", "kanban"].includes(String(approval.source)) ||
      typeof approval.summary !== "string" ||
      !approval.summary ||
      approval.summary.length > 4096 ||
      typeof approval.recordedAt !== "string" ||
      !Number.isFinite(Date.parse(approval.recordedAt)) ||
      !Array.isArray(evidence) ||
      !evidence.length ||
      evidence.length > 16 ||
      !Array.isArray(scopes) ||
      !scopes.length ||
      scopes.length > 2 ||
      new Set(scopes).size !== scopes.length ||
      scopes.some((scope) => !["publication", "merge-close"].includes(String(scope)))
    )
      throw new Error("Invalid local validation exception.");
    const parsedEvidence = evidence.map((rawEvidence) => {
      const item = record(rawEvidence, "local validation exception evidence");
      exactKeys(item, ["kind", "path", "summary"], "local validation exception evidence");
      if (
        !["focused-repeat", "diagnostic-log", "tool-selection-proof"].includes(String(item.kind)) ||
        typeof item.path !== "string" ||
        !item.path ||
        item.path.length > 4096 ||
        typeof item.summary !== "string" ||
        !item.summary ||
        item.summary.length > 4096
      )
        throw new Error("Invalid local validation exception evidence.");
      return item as {
        kind: "focused-repeat" | "diagnostic-log" | "tool-selection-proof";
        path: string;
        summary: string;
      };
    });
    const requirement = requirements.find((item) => item.id === exception.requirementId);
    if (
      !requirement ||
      requirement.kind !== "final-validation" ||
      requirement.repository !== exception.repository ||
      !observations.some(
        (item) =>
          item.requestId === exception.failedObservation &&
          item.requirementId === exception.requirementId &&
          item.revision === exception.revision &&
          item.outcome !== "passed",
      )
    )
      throw new Error("Validation exception must cite a failed final observation.");
    return {
      version: 1 as const,
      id: exception.id as string,
      kind: "operator-approved-final-validation-exception" as const,
      repository: exception.repository as string,
      requirementId: exception.requirementId as string,
      revision: exception.revision as string,
      reason: "deterministic-validation-environment-failure" as const,
      failedObservation: exception.failedObservation as string,
      operatorApproval: {
        source: approval.source as "operator-message" | "task-state" | "trace" | "kanban",
        summary: approval.summary as string,
        recordedAt: approval.recordedAt as string,
      },
      supportingEvidence: parsedEvidence,
      allowedScopes: scopes as Array<"publication" | "merge-close">,
    };
  });
  return {
    version: 1,
    legacyFailure: journal.legacyFailure as string | null,
    requirements,
    observations,
    ...(parsedExceptions.length ? { exceptions: parsedExceptions } : {}),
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

export function emptyIntakeKanbanMetadata(): KanbanMetadata {
  return {
    ...emptyKanbanMetadata(),
    currentLane: "Intake",
    substate: "Ready",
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
