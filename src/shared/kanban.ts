import type { ChangeSize } from "./changeSize";

export type KanbanGuardrailStatus =
  "not-required" | "not-started" | "running" | "passed" | "failed" | "skipped" | "needs-operator";

export type KanbanGuardrail = {
  label: string;
  checked: boolean;
  status: KanbanGuardrailStatus | null;
  group: string | null;
  evidence: string | null;
  reason: string | null;
  command: string | null;
};

export type KanbanLane =
  "Intake" | "Coding" | "QA" | "Review/PR" | "Integrate" | "Done" | "Cancelled";

export type KanbanTransition = {
  at: string | null;
  phase?: string | null;
  fromLane: string | null;
  toLane: string | null;
  reason: string | null;
  evidence?: string | null;
  nextAction?: string | null;
};

type KanbanDeliveryDisposition = {
  kind: "accepted-unmerged";
  reason: string;
};

export type KanbanChangeSize = ChangeSize & { measuredAt: string };

export type KanbanCiTimeRun = {
  runId: number;
  attempt: number;
  workflow: string;
  headSha: string;
  conclusion: string;
  requestedAt: string;
  completedAt: string | null;
  runners: Array<{ runner: string; seconds: number }>;
};

export type KanbanCiTime = {
  mergeCommit: string;
  headRepository: string;
  measuredAt: string;
  runs: KanbanCiTimeRun[];
};

export type KanbanPullRequest = {
  changeSize?: KanbanChangeSize;
  ciTime?: KanbanCiTime;
  deliveryDisposition?: KanbanDeliveryDisposition | null;
  number: number | null;
  url: string | null;
  state: string | null;
  ci: string | null;
  taskLink: string | null;
};

export type KanbanRepository = {
  name: string;
  baseBranch: string | null;
  featureBranch: string | null;
  deployTarget: string | null;
  pullRequests: KanbanPullRequest[];
};

export type KanbanRemoteCiCheck = {
  name: string;
  status: string | null;
  conclusion: string | null;
  detailsUrl: string | null;
};

export type KanbanRemoteCiRepository = {
  label: string | null;
  owner: string;
  name: string;
};

export type KanbanRemoteCiWorkflow = {
  name: string | null;
  path: string | null;
  id: string | null;
};

export type KanbanRemoteCiObservation = {
  runId: number | null;
  runUrl: string | null;
  branch: string | null;
  headSha: string | null;
  status: string | null;
  conclusion: string | null;
  observedAt: string | null;
  error: string | null;
  checks: KanbanRemoteCiCheck[];
};

export type KanbanMergeSession = {
  rpcSessionId: string;
  runId: string;
  sessionPath: string;
  taskIdentity: string;
  submissionId: string;
  pendingRefusal: string;
};

export type KanbanMergeDelegation = {
  version: 1 | 2;
  generation: number;
  headSha: string;
  baseBranch: string;
  state: "granted" | "revoked" | "executing" | "merged";
  executionStartedAt: string | null;
  history: Array<{
    generation: number;
    action: "grant" | "revoke" | "handoff";
    origin: "ui" | "chat" | "task-session";
    messageId: string | null;
    session?: KanbanMergeSession;
    at: string;
  }>;
};

export type KanbanRemoteCiEnrollmentIdentity = {
  version: 1;
  repository: KanbanRemoteCiRepository;
  workflow: KanbanRemoteCiWorkflow;
  requiredChecks: string[];
};

export type KanbanRemoteCiRequest = {
  enrollmentIdentity?: KanbanRemoteCiEnrollmentIdentity;
  requestId: string;
  epicId: string;
  epicPath: string;
  taskId: string;
  taskPath: string;
  repository: KanbanRemoteCiRepository;
  kind: "feature" | "base";
  workflow: KanbanRemoteCiWorkflow;
  requiredChecks: string[];
  targetBranch: string | null;
  targetRef: string;
  requiredSha: string;
  pullRequest: { number: number | null; url: string | null } | null;
  registeredAt: string;
  state: "pending" | "merge-pending" | "failed" | "unavailable";
  lastObservation: KanbanRemoteCiObservation | null;
  mergeDelegation?: KanbanMergeDelegation;
};

export type KanbanRemoteCiCoverage = {
  version: 1;
  requiredSha: string;
  createdAt: string;
  requiredChecks: string[];
  merge?: {
    featureRequestId: string;
    featureSha: string;
    featureBranch: string;
    mergeSha: string;
    prUrl: string;
  };
};

export type KanbanRemoteCiRunHistory = {
  enrollmentIdentity?: KanbanRemoteCiEnrollmentIdentity;
  coverage?: KanbanRemoteCiCoverage;
  mergeDelegation?: KanbanMergeDelegation;
  mergeError?: string;
  runId: number | null;
  attempt: number | null;
  runUrl: string | null;
  repository: KanbanRemoteCiRepository;
  workflow: KanbanRemoteCiWorkflow;
  branch: string | null;
  headSha: string | null;
  status: string | null;
  conclusion: string | null;
  observedAt: string;
  requestIds: string[];
  epicId: string;
  taskId: string;
  checks: KanbanRemoteCiCheck[];
};

export type KanbanRemoteCi = {
  activeRequests: KanbanRemoteCiRequest[];
  runHistory: KanbanRemoteCiRunHistory[];
};

type KanbanHistoricalExecutionEvidence = {
  field: string;
  value: unknown;
  reason: string;
};

type KanbanPushback = {
  failedCheck: string | null;
  observed: string | null;
  expected: string | null;
  repro: string | null;
  evidence: string | null;
  returnCriteria: string | null;
};

export type KanbanHitlGates = {
  qaManualSmoke: boolean;
  reviewPr: boolean;
  deployRelease?: boolean;
};

export type KanbanSchedulerRunState =
  | "idle"
  | "queued"
  | "preflight"
  | "starting"
  | "running"
  | "pausing"
  | "stopping"
  | "handoff-writing"
  | "succeeded"
  | "needs-operator"
  | "failed"
  | "blocked"
  | "timeout"
  | "cancelled";

type KanbanSchedulerMetadata = {
  runState: KanbanSchedulerRunState | null;
  runId: string | null;
  attempt: number | null;
  controller: string | null;
  taskPath: string | null;
  version: string | null;
  piSession: string | null;
  piSessionName: string | null;
  piSessionPath: string | null;
  continuationOf: string | null;
  executionModel: string | null;
  sessionCostUsd: number | null;
  started: string | null;
  lastHeartbeat: string | null;
  pauseRequested: boolean | null;
  stopRequested: boolean | null;
  stopReason: string | null;
  lastOutcome: string | null;
};

export type KanbanClassification = {
  workType: string;
  area: string;
};

export type TaskSessionKind = "planning" | "implementation" | "review" | "followUpFixes";
export type TaskSessionDetails = {
  rows: {
    kind: TaskSessionKind;
    model: string | null;
    knownCostUsd: number | null;
    incomplete: boolean;
    turns: number | null;
    workingMs: number | null;
    timeIncomplete: boolean;
  }[];
  reviewed: "yes" | "notNeeded" | "unknown" | "no";
  extraFixes: boolean;
};

export type KanbanMetadata = {
  schemaVersion: 1;
  classification: KanbanClassification;
  successor?: string;
  modeType: string | null;
  autonomyLevel: string | null;
  ownerSession: string | null;
  lastUpdated: string | null;
  allowedActions: string[];
  forbiddenActions: string[];
  timeBudget: string | null;
  stopConditions: string[];
  lanePersona: string | null;
  hitlGates: KanbanHitlGates | null;
  currentLane: KanbanLane;
  substate: string | null;
  returnCount: number | null;
  targetReturnLane: string | null;
  repositories: KanbanRepository[];
  guardrails: KanbanGuardrail[];
  handoffNextAction: string | null;
  handoffResumePrompt: string | null;
  handoffEvidence: string | null;
  transitions: KanbanTransition[];
  pushback: KanbanPushback | null;
  scheduler: KanbanSchedulerMetadata | null;
  implementationStartedAt?: string | null;
  createdWithPivanVersion?: string | null;
  plannerModel?: string | null;
  plannerSessionPath?: string | null;
  firstImplementationPivanVersion?: string | null;
  planningSessionCostUsd?: number | null;
  warnings: string[];
  historicalExecutionEvidence: KanbanHistoricalExecutionEvidence[];
  remoteCi?: KanbanRemoteCi;
};
