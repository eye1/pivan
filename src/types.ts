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
  /** Read-only Done/Cancelled age evidence; not a successful-completion metric. */
  terminalAt?: string | null;
  goalText?: string | null;
  whatsLeftText?: string | null;
  notesText?: string | null;
  planGoalText?: string | null;
  planSummaryText?: string | null;
  /** Full Details candidates alongside unchanged compact excerpts; absent in older summaries. */
  briefSources?: {
    goalText: string | null;
    notesText: string | null;
    planGoalText: string | null;
    planSummaryText: string | null;
  };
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

export type AgentStatus = "busy" | "idle" | "unknown";
