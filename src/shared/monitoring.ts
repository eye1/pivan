// Native monitoring wire contracts shared by transport, state and pure projections.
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
