import type { KanbanMetadata } from "./shared/kanban";

export type SidebarView = "project" | "tasks" | "diff" | "pi-sessions";

type WorkspaceCurrentUser = {
  name: string | null;
  error: string | null;
};

export type WorkspaceSummary = {
  root: string;
  repositoriesRoot?: string;
  epics: EpicSummary[];
  repos: RepoSummary[];
  currentUser?: WorkspaceCurrentUser | null;
  /** Explicit migration evidence aliases; never canonical task selectors. */
  historicalTaskPaths?: Record<string, string>;
};

export type {
  WorkspaceValidationResult,
  WorkspaceSetupState,
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  PrerequisiteCheckResult,
  PrerequisiteCheckReport,
  PiReadinessReport,
} from "./shared/onboarding";
import type { WorkspaceValidationResult } from "./shared/onboarding";

export type PivanWorktreeRootInfo = {
  root: string;
};

export type WorkspaceCloneResult = {
  targetPath: string;
  selected: boolean;
  validation: WorkspaceValidationResult;
  workspace: WorkspaceSummary | null;
};

export type EpicSummary = {
  id: string;
  slug: string;
  path: string;
  statusText: string | null;
  tasks: TaskSummary[];
};
type LockInfo = {
  owner: string;
  started: string;
};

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

type TaskCreationState = "creating" | "finalized";

export type TaskSummary = {
  id: string;
  slug: string;
  path: string;
  hasChecklist: boolean;
  hasTechSpec?: boolean;
  artifactRoot?: string | null;
  statusText: string | null;
  progressText: string | null;
  progressPercent: number | null;
  taskCreationState?: TaskCreationState | null;
  createdBy?: string | null;
  createdDate?: string | null;
  completedAt?: string | null;
  goalText?: string | null;
  whatsLeftText?: string | null;
  notesText?: string | null;
  planGoalText?: string | null;
  planSummaryText?: string | null;
  lock: LockInfo | null;
  kanban?: KanbanMetadata | null;
};

type RepoSummary = {
  name: string;
  path: string;
  isGitRepo: boolean;
};

export type FileTreeEntry = {
  name: string;
  path: string;
  isDirectory: boolean;
  isFile: boolean;
};

export type FileSearchResult = {
  name: string;
  path: string;
  relativePath: string;
};

// Each tab variant has a `kind` field that is the reliable discriminant for
// render branches.

export type ProjectTreeNode = {
  id: string;
  name: string;
  path: string;
  isDirectory: boolean;
  isFile: boolean;
  children: ProjectTreeNode[];
};

export type { GitChangedFile, GitRepoStatus, MultiRepoGitStatus } from "./shared/git";

export type AgentStatus = "busy" | "idle" | "unknown";

export type { PiRpcDiffPayload } from "./types/piRpcDiff";

export type {
  EditRecord,
  DiffRecord,
  CockpitSessionFile,
  CockpitTurn,
  SessionActivity,
  CockpitDiffSelection,
} from "./shared/cockpitFacts";

export type { OpenTab, AgentDiffTab, MarkdownMode } from "./shared/editorTabs";
export { LIVE_COCKPIT_TAB_ID } from "./shared/editorTabs";

export type {
  ParsedChecklistItem,
  ParsedChecklistSection,
  ParsedChecklistDocument,
  ParsedTraceEntry,
  ParsedTraceDocument,
} from "./shared/taskArtifacts";
