type CiMonitorState = "passed" | "pending" | "failed" | "unknown" | "unavailable";

type CiMonitorCheck = {
  name: string;
  status: string | null;
  conclusion: string | null;
  detailsUrl: string | null;
};

export type CiMonitorRecord = {
  taskPath: string;
  prRef: string;
  prUrl: string | null;
  prNumber: number | null;
  headRefName: string | null;
  state: CiMonitorState;
  summary: string;
  checkedAt: string;
  failingChecks: CiMonitorCheck[];
  pendingChecks: CiMonitorCheck[];
  error: string | null;
};

export type WorkspaceCiMonitorRecord = {
  source: "harness-control" | "local-harness";
  repository: string | null;
  branch: string;
  state: CiMonitorState;
  summary: string;
  checkedAt: string;
  runId: number | null;
  runName: string | null;
  runUrl: string | null;
  headSha: string | null;
  failingChecks: CiMonitorCheck[];
  pendingChecks: CiMonitorCheck[];
  error: string | null;
};

export type CiMonitorSnapshot = {
  workspaceRoot: string;
  checkedAt: string;
  prRecords: CiMonitorRecord[];
  workspaceHealth: WorkspaceCiMonitorRecord;
};

type BranchCiOutcome = {
  scope: string;
  state: "passed" | "pending" | "failed" | "unavailable";
  revision: string;
  name?: string;
  path?: string | null;
  url?: string | null;
  reason?: string;
  runId?: number;
  attempt?: number;
};

export type RemoteCiRunDecision = {
  repository: string;
  runId: number;
  attempt: number;
  reason: string;
};

export type ProtectedRepairRun = {
  scope: "protected-run-v2";
  repository: string;
  repositoryId: number;
  runId: number;
  attempt: number;
  headSha: string;
  branch: string;
  event: string;
  workflowId: number;
  workflowPath: string;
  workflowName: string;
};

type RemoteCiRunFailure = {
  kind: "no-jobs";
  status: "completed";
  conclusion: "failure" | "timed_out" | "action_required";
  runUrl: string;
  cause: null;
};

export type RemoteCiRepairInspection = {
  runId: number;
  attempt: number;
  headSha: string;
  scope: "protected-run-v2";
  selection: string;
  runFailure?: RemoteCiRunFailure;
  failures: Array<{
    jobId: number;
    name: string;
    jobUrl: string;
    conclusion: "failure" | "timed_out" | "action_required";
  }>;
  epics: Array<{ path: string; label: string }>;
  availableEpics: Array<{ path: string; label: string }>;
  destinationDiagnostics: Array<{
    epicPath: string;
    label: string;
    kind: "setup-required" | "unavailable";
    message: string;
  }>;
};

export type RemoteCiRepairResult = {
  key: string;
  taskPath: string | null;
  taskId: string | null;
  publication: { state: "published" | "pending" | "uncertain"; failure?: string | null };
  start: {
    state: "authorized" | "not-requested" | "refused" | "uncertain" | "confirmed";
    message?: string;
  };
  replayed: boolean;
  retryable?: boolean;
  nextAction: string;
};

export type ProtectedBranchCi = {
  repository: string;
  branch: string;
  revision: string | null;
  state: BranchCiOutcome["state"] | "not-configured";
  checkedAt?: string;
  attemptedAt?: string;
  context?: { workflowId: number; event: string; ref: string; pr: number | null };
  current?: boolean;
  configuration?: {
    repository: string;
    base: string;
    hostedCi: false;
    checks: [];
    origin: "operator-declared" | "provider-discovered";
  };
  error?: string | null;
  recoveryPending?: boolean;
  detached?: boolean;
  commitUrl?: string;
  failures: Record<string, BranchCiOutcome>;
  outcomes?: Record<string, BranchCiOutcome>;
  history?: Array<BranchCiOutcome & { disposition: string }>;
};

type TaskBranchCiResult = {
  taskPath: string;
  repository: string;
  pr: number | null;
  prUrl: string | null;
  base: string | null;
  revision: string | null;
  kind?: "delivery" | "requested-revision";
  diagnostic?: string;
  result: {
    state: "passed" | "failed";
    checkedAt: string;
    revision: string;
    deliveredRevision: string;
    relation: "exact" | "later-included-recovery";
    outcomes: Record<string, BranchCiOutcome>;
  } | null;
};

export type BranchHealthSnapshot = {
  selectionIncomplete: boolean;
  schemaVersion: 2;
  diagnostics?: Array<{ path: string; reason: string }>;
  workspace: string;
  checkedAt: string;
  repositories: Array<{
    repository: string;
    providerId?: number | null;
    aliases?: string[];
    error: string | null;
    discoveredAt?: string;
    attemptedAt?: string;
    eventError?: string | null;
    eligibility: {
      state: "active" | "inactive" | "unknown";
      checkedAt: string;
      references: Array<{
        taskPath: string;
        status: string;
        closedAt: string | null;
        base: string | null;
      }>;
    };
    branches: Record<string, ProtectedBranchCi>;
    contexts: Record<string, ProtectedBranchCi>;
  }>;
  tasks: TaskBranchCiResult[];
  error: string | null;
  summary: {
    enrolledRepositories: number;
    activeRepositories: number;
    retained: number;
    notConfigured: number;
    branches: number;
    attention: number;
    pending: number;
    unavailable: number;
  };
};

export type RemoteCiMonitorSnapshot = {
  checkedAt: string;
  workspaceRoot: string;
  state: "passed" | "pending" | "merge-pending" | "failed" | "unavailable" | "unknown";
  summary: string;
  active: number;
  resolved: number;
  failed: number;
  unavailable: number;
  mergePending: number;
  changedTasks: number;
  raw: unknown;
  error: string | null;
};

export type TrackedPrTask = {
  taskPath: string;
  prRef: string;
  repoPath: string | null;
};

export type StartCiMonitorSchedulerRequest = {
  workspaceRoot: string;
  trackedPrTasks: TrackedPrTask[];
  intervalMs?: number;
};

export type LocalCiHistoryErrorRequest = {
  workspaceRoot: string;
  monitorStage: "scheduler-start" | "scheduler-request" | "snapshot-listener";
  summary: string;
  error: string;
};

export type StartRemoteCiMonitorSchedulerRequest = {
  workspaceRoot: string;
  intervalMs?: number;
};
