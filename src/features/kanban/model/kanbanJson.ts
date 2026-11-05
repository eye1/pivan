import type { KanbanTask as TaskSummary } from "../domain/runContract";
import { isCanonicalTaskId } from "../../../lib/taskIdentity";
import { parseImplementationTimestamp } from "./kanbanImplementationTimestamp";
import { parseKanbanProvenance } from "./kanbanProvenance";
import { parseMergeHandoffSession } from "./mergeHandoffSession";
import type {
  KanbanGuardrail,
  KanbanGuardrailStatus,
  KanbanLane,
  KanbanMetadata,
  KanbanMergeDelegation,
  KanbanPullRequest,
  KanbanRepository,
  KanbanSchedulerRunState,
  KanbanTransition,
  KanbanRemoteCi,
  KanbanRemoteCiCheck,
  KanbanRemoteCiCoverage,
  KanbanRemoteCiEnrollmentIdentity,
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

const REPOSITORY_KEYS = ["name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"];
const PR_KEYS = ["number", "url", "state", "ci", "taskLink"];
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
  // Copy own JSON properties only; inherited keys never supply known controls.
  return { ...value } as Record<string, unknown>;
}

function requiredKeys(value: Record<string, unknown>, keys: readonly string[], path: string) {
  const missing = keys.filter((key) => !Object.prototype.hasOwnProperty.call(value, key));
  if (missing.length) {
    throw new Error(`${path} schema mismatch (missing: ${missing.join(", ")}).`);
  }
  // Extra v1 fields stay opaque. Each projection spreads the original own
  // properties first, then overwrites only validated/normalized known fields.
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
  requiredKeys(item, PR_KEYS, path);
  const number = item.number;
  if (number !== null && (!Number.isInteger(number) || Number(number) < 1)) {
    throw new Error(`${path}.number must be a positive integer or null.`);
  }
  const url = nullableString(item.url, `${path}.url`);
  if (url !== null && !PR_URL.test(url))
    throw new Error(`${path}.url must be a canonical GitHub PR URL.`);
  let deliveryDisposition;
  if (item.deliveryDisposition !== undefined && item.deliveryDisposition !== null) {
    const dispositionPath = `${path}.deliveryDisposition`;
    const disposition = record(item.deliveryDisposition, dispositionPath);
    requiredKeys(disposition, ["kind", "reason"], dispositionPath);
    if (disposition.kind !== "accepted-unmerged")
      throw new Error(`${dispositionPath}.kind must be accepted-unmerged.`);
    deliveryDisposition = {
      ...disposition,
      kind: "accepted-unmerged" as const,
      reason: typedString(disposition.reason, `${dispositionPath}.reason`),
    };
  }
  return {
    ...item,
    ...(deliveryDisposition ? { deliveryDisposition } : {}),
    number: number === null ? null : Number(number),
    url,
    state: nullableString(item.state, `${path}.state`),
    ci: nullableString(item.ci, `${path}.ci`),
    taskLink: nullableString(item.taskLink, `${path}.taskLink`),
  };
}

function repository(value: unknown, path: string): KanbanRepository {
  const item = record(value, path);
  requiredKeys(item, REPOSITORY_KEYS, path);
  if (!Array.isArray(item.pullRequests)) throw new Error(`${path}.pullRequests must be an array.`);
  return {
    ...item,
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
  requiredKeys(item, REMOTE_CI_REPOSITORY_KEYS, path);
  return {
    ...item,
    label: nullableString(item.label, `${path}.label`),
    owner: typedString(item.owner, `${path}.owner`),
    name: typedString(item.name, `${path}.name`),
  };
}

function remoteCiWorkflow(value: unknown, path: string): KanbanRemoteCiWorkflow {
  const item = record(value, path);
  requiredKeys(item, REMOTE_CI_WORKFLOW_KEYS, path);
  return {
    ...item,
    name: nullableString(item.name, `${path}.name`),
    path: nullableString(item.path, `${path}.path`),
    id: nullableString(item.id, `${path}.id`),
  };
}

function remoteCiCheck(value: unknown, path: string): KanbanRemoteCiCheck {
  const item = record(value, path);
  requiredKeys(item, REMOTE_CI_CHECK_KEYS, path);
  return {
    ...item,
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
  requiredKeys(item, REMOTE_CI_OBSERVATION_KEYS, path);
  if (!Array.isArray(item.checks)) throw new Error(`${path}.checks must be an array.`);
  return {
    ...item,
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

function mergeDelegation(value: unknown, path: string): KanbanMergeDelegation {
  const item = record(value, path);
  requiredKeys(
    item,
    ["version", "generation", "headSha", "baseBranch", "state", "executionStartedAt", "history"],
    path,
  );
  if (
    (item.version !== 1 && item.version !== 2) ||
    !Number.isInteger(item.generation) ||
    Number(item.generation) < 1 ||
    !["granted", "revoked", "executing", "merged"].includes(String(item.state)) ||
    !Array.isArray(item.history) ||
    item.history.length < 1 ||
    item.history.length > 128
  ) {
    throw new Error(`${path}: unsupported merge control.`);
  }
  const history: KanbanMergeDelegation["history"] = item.history.map((raw, index) => {
    const event = record(raw, `${path}.history[${index}]`);
    requiredKeys(event, ["generation", "action", "origin", "messageId", "at"], path);
    const handoff = event.action === "handoff" && event.origin === "task-session";
    let session: KanbanMergeDelegation["history"][number]["session"];
    if (handoff) {
      if (item.version !== 2 || event.messageId !== null) {
        throw new Error(`${path}: handoff requires v2 and native session attribution.`);
      }
      session = parseMergeHandoffSession(event.session, `${path}.session`);
    }
    if (
      event.generation !== index + 1 ||
      (!handoff &&
        ((event.action !== "grant" && event.action !== "revoke") ||
          (event.origin !== "ui" && event.origin !== "chat") ||
          (event.origin === "ui"
            ? event.messageId !== null
            : !/^[a-f0-9]{64}$/.test(String(event.messageId)))))
    ) {
      throw new Error(`${path}: invalid operator control history.`);
    }
    return {
      ...event,
      generation: index + 1,
      action: event.action as KanbanMergeDelegation["history"][number]["action"],
      origin: event.origin as KanbanMergeDelegation["history"][number]["origin"],
      ...(session ? { session } : {}),
      messageId: nullableString(event.messageId, path),
      at: timestamp(typedString(event.at, path), path) ?? "",
    };
  });
  const executionStartedAt = timestamp(item.executionStartedAt, path);
  if (
    item.generation !== history.length ||
    (item.version === 2 && !history.some((event) => event.action === "handoff")) ||
    (item.state === "granted" &&
      (!["grant", "handoff"].includes(history[history.length - 1]?.action ?? "") ||
        executionStartedAt !== null)) ||
    (item.state === "revoked" && history[history.length - 1]?.action !== "revoke") ||
    (item.state === "executing" && !executionStartedAt)
  ) {
    throw new Error(`${path}: inconsistent merge control generation/state.`);
  }
  return {
    ...item,
    version: item.version as 1 | 2,
    generation: Number(item.generation),
    headSha: typedString(item.headSha, path),
    baseBranch: typedString(item.baseBranch, path),
    state: item.state as KanbanMergeDelegation["state"],
    executionStartedAt,
    history,
  };
}

function isCoverageCalendarInstant(value: string): boolean {
  // Python's canonical fromisoformat normalizes offset minutes (e.g. +02:60).
  // Validate its bounded total offset without changing the retained wire value
  // or broadening the unrelated implementation-start timestamp contract.
  const offsetMinutes = value.endsWith("Z")
    ? 0
    : Number(value.slice(20, 22)) * 60 + Number(value.slice(23, 25));
  return (
    !value.startsWith("0000-") &&
    offsetMinutes < 24 * 60 &&
    parseImplementationTimestamp(`${value.slice(0, 19)}Z`) !== null
  );
}

function remoteCiCoverage(value: unknown, path: string): KanbanRemoteCiCoverage {
  const item = record(value, path);
  requiredKeys(
    item,
    [
      "version",
      "requiredSha",
      "createdAt",
      "requiredChecks",
      ...("merge" in item ? ["merge"] : []),
    ],
    path,
  );
  if (item.version !== 1) throw new Error(`${path}.version must be 1.`);
  const createdAt = timestamp(item.createdAt, `${path}.createdAt`);
  if (!createdAt || !isCoverageCalendarInstant(createdAt)) {
    throw new Error(`${path}.createdAt must be a valid calendar instant.`);
  }
  let merge: KanbanRemoteCiCoverage["merge"];
  if ("merge" in item) {
    const mergePath = `${path}.merge`;
    const binding = record(item.merge, mergePath);
    requiredKeys(
      binding,
      ["featureRequestId", "featureSha", "featureBranch", "mergeSha", "prUrl"],
      mergePath,
    );
    const prUrl = typedString(binding.prUrl, `${mergePath}.prUrl`);
    if (!/^https:\/\/github\.com\/[^/\s;,]+\/[^/\s;,]+\/pull\/\d+$/i.test(prUrl)) {
      throw new Error(`${mergePath}.prUrl must be a pull-request URL.`);
    }
    merge = {
      ...binding,
      featureRequestId: typedString(binding.featureRequestId, `${mergePath}.featureRequestId`),
      featureSha: typedString(binding.featureSha, `${mergePath}.featureSha`),
      featureBranch: typedString(binding.featureBranch, `${mergePath}.featureBranch`),
      mergeSha: typedString(binding.mergeSha, `${mergePath}.mergeSha`),
      prUrl,
    };
  }
  return {
    ...item,
    version: 1,
    requiredSha: typedString(item.requiredSha, `${path}.requiredSha`),
    createdAt,
    requiredChecks: strings(item.requiredChecks, `${path}.requiredChecks`),
    ...(merge ? { merge } : {}),
  };
}

function remoteCiEnrollmentIdentity(
  value: unknown,
  path: string,
): KanbanRemoteCiEnrollmentIdentity {
  const identity = record(value, path);
  requiredKeys(identity, ["version", "repository", "workflow", "requiredChecks"], path);
  if (identity.version !== 1) throw new Error(`${path}.version must be 1`);
  return {
    ...identity,
    version: 1,
    repository: remoteCiRepository(identity.repository, `${path}.repository`),
    workflow: remoteCiWorkflow(identity.workflow, `${path}.workflow`),
    requiredChecks: strings(identity.requiredChecks, `${path}.requiredChecks`),
  };
}

function remoteCi(value: unknown, path = "kanban.json.remoteCi"): KanbanRemoteCi {
  const item = record(value, path);
  requiredKeys(item, REMOTE_CI_KEYS, path);
  if (!Array.isArray(item.activeRequests))
    throw new Error(`${path}.activeRequests must be an array.`);
  if (!Array.isArray(item.runHistory)) throw new Error(`${path}.runHistory must be an array.`);
  const activeRequests = item.activeRequests.map((entry, index) => {
    const request = record(entry, `${path}.activeRequests[${index}]`);
    requiredKeys(
      request,
      [...REMOTE_CI_REQUEST_KEYS, ...("mergeDelegation" in request ? ["mergeDelegation"] : [])],
      `${path}.activeRequests[${index}]`,
    );
    if (!Array.isArray(request.requiredChecks))
      throw new Error(`${path}.activeRequests[${index}].requiredChecks must be an array.`);
    let enrollmentIdentity;
    if ("enrollmentIdentity" in request) {
      const identityPath = `${path}.activeRequests[${index}].enrollmentIdentity`;
      const identity = remoteCiEnrollmentIdentity(request.enrollmentIdentity, identityPath);
      const { repository, workflow, requiredChecks } = identity;
      const effectiveChecks = strings(request.requiredChecks, `${identityPath}.effectiveChecks`);
      const currentRepository = record(request.repository, `${identityPath}.effectiveRepository`);
      const currentWorkflow = record(request.workflow, `${identityPath}.effectiveWorkflow`);
      if (
        identity.version !== 1 ||
        request.kind !== "base" ||
        repository.owner !== currentRepository.owner ||
        repository.name !== currentRepository.name ||
        requiredChecks.some((check) => !effectiveChecks.includes(check)) ||
        Object.entries(workflow).some(
          ([key, value]) =>
            (["name", "path", "id"].includes(key) ? Boolean(value) : true) &&
            (!(key in currentWorkflow) || currentWorkflow[key] !== value),
        )
      )
        throw new Error(`${identityPath} conflicts with effective enrollment`);
      enrollmentIdentity = {
        ...identity,
        version: 1 as const,
        repository,
        workflow,
        requiredChecks,
      };
    }
    const pullRequest =
      request.pullRequest === null
        ? null
        : record(request.pullRequest, `${path}.activeRequests[${index}].pullRequest`);
    if (pullRequest)
      requiredKeys(
        pullRequest,
        REMOTE_CI_PULL_REQUEST_KEYS,
        `${path}.activeRequests[${index}].pullRequest`,
      );
    if (request.kind !== "feature" && request.kind !== "base")
      throw new Error(`${path}.activeRequests[${index}].kind is invalid.`);
    if (!["pending", "merge-pending", "failed", "unavailable"].includes(String(request.state)))
      throw new Error(`${path}.activeRequests[${index}].state is invalid.`);
    return {
      ...request,
      ...(enrollmentIdentity ? { enrollmentIdentity } : {}),
      ...("mergeDelegation" in request
        ? {
            mergeDelegation: mergeDelegation(
              request.mergeDelegation,
              `${path}.activeRequests[${index}].mergeDelegation`,
            ),
          }
        : {}),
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
            ...pullRequest,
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
    requiredKeys(
      history,
      [
        ...REMOTE_CI_HISTORY_KEYS,
        ...("coverage" in history ? ["coverage"] : []),
        ...("mergeDelegation" in history ? ["mergeDelegation"] : []),
        ...("mergeError" in history ? ["mergeError"] : []),
      ],
      `${path}.runHistory[${index}]`,
    );
    if (!Array.isArray(history.requestIds))
      throw new Error(`${path}.runHistory[${index}].requestIds must be an array.`);
    if (!Array.isArray(history.checks))
      throw new Error(`${path}.runHistory[${index}].checks must be an array.`);
    return {
      ...history,
      ...("enrollmentIdentity" in history
        ? {
            enrollmentIdentity: remoteCiEnrollmentIdentity(
              history.enrollmentIdentity,
              `${path}.runHistory[${index}].enrollmentIdentity`,
            ),
          }
        : {}),
      ...("coverage" in history
        ? { coverage: remoteCiCoverage(history.coverage, `${path}.runHistory[${index}].coverage`) }
        : {}),
      ...("mergeDelegation" in history
        ? {
            mergeDelegation: mergeDelegation(
              history.mergeDelegation,
              `${path}.runHistory[${index}].mergeDelegation`,
            ),
          }
        : {}),
      ...("mergeError" in history
        ? { mergeError: typedString(history.mergeError, `${path}.runHistory[${index}].mergeError`) }
        : {}),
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
  return { ...item, activeRequests, runHistory };
}

function guardrail(value: unknown, path: string): KanbanGuardrail {
  const item = record(value, path);
  requiredKeys(item, GUARDRAIL_KEYS, path);
  const status = nullableString(item.status, `${path}.status`);
  if (status !== null && !GUARDRAIL_STATUSES.has(status as KanbanGuardrailStatus)) {
    throw new Error(`${path}.status is not a supported guardrail status.`);
  }
  if (typeof item.checked !== "boolean") throw new Error(`${path}.checked must be boolean.`);
  return {
    ...item,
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
  return {
    ...item,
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
  requiredKeys(item, REQUIRED_KANBAN_KEYS, "kanban.json");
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
    requiredKeys(normalizedHitl, HITL_KEYS, "kanban.json.hitlGates");
    if (
      typeof normalizedHitl.qaManualSmoke !== "boolean" ||
      typeof normalizedHitl.reviewPr !== "boolean" ||
      typeof normalizedHitl.deployRelease !== "boolean"
    ) {
      throw new Error("kanban.json hitlGates values must be boolean.");
    }
  }

  const pushback = item.pushback === null ? null : record(item.pushback, "kanban.json.pushback");
  if (pushback) requiredKeys(pushback, PUSHBACK_KEYS, "kanban.json.pushback");

  const scheduler =
    item.scheduler === null ? null : record(item.scheduler, "kanban.json.scheduler");
  if (scheduler) {
    // Legacy task deadlines are inert input, never part of the active read/write model.
    const currentScheduler = { ...scheduler };
    delete currentScheduler.deadline;
    requiredKeys(currentScheduler, SCHEDULER_KEYS, "kanban.json.scheduler");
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
    requiredKeys(evidence, HISTORICAL_KEYS, `kanban.json.historicalExecutionEvidence[${index}]`);
    return {
      ...evidence,
      field: typedString(evidence.field, `kanban.json.historicalExecutionEvidence[${index}].field`),
      value: evidence.value,
      reason: typedString(
        evidence.reason,
        `kanban.json.historicalExecutionEvidence[${index}].reason`,
      ),
    };
  });

  return {
    ...item,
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
          ...normalizedHitl,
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
          ...pushback,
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
          ...Object.fromEntries(Object.entries(scheduler).filter(([key]) => key !== "deadline")),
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
    ...parseKanbanProvenance(item),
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
