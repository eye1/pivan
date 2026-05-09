export type SidebarView = "project" | "tasks" | "diff";
export type MarkdownMode = "source" | "preview" | "split";

export type WorkspaceSummary = {
  root: string;
  epics: EpicSummary[];
  repos: RepoSummary[];
};

export type EpicSummary = {
  id: string;
  slug: string;
  path: string;
  statusText: string | null;
  tasks: TaskSummary[];
};

export type LockInfo = {
  owner: string;
  started: string;
};

export type TaskSummary = {
  id: string;
  slug: string;
  path: string;
  hasChecklist: boolean;
  latestVersion: string | null;
  statusText: string | null;
  progressText: string | null;
  progressPercent: number | null;
  lock: LockInfo | null;
};

export type RepoSummary = {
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

export type GitChangedFile = {
  path: string;
  repoRelativePath: string;
  status: string;
};

export type GitRepoStatus = {
  repoRoot: string;
  branch: string | null;
  files: GitChangedFile[];
};

export type AgentStatus = "busy" | "idle" | "awaiting-input" | "unknown";

export type HarnessEventType =
  | "session-ended"
  | "file-editing"
  | "file-edited"
  | "task-activated"
  | "agent-busy"
  | "agent-idle"
  | "agent-awaiting-input"
  | "checkpoint-created"
  | "session-updated"
  | "files-updated"
  | "phase-updated";

export type BridgeDiffPayload = {
  before: string;
  after: string;
};

export type EditRecord = {
  ts: number;
  before: string;
  after: string;
};

export type CockpitTurnFile = {
  path: string;
  firstEditTs: number;
  lastEditTs: number;
  edits: EditRecord[];
};

export type CockpitTurn = {
  turnId: string;
  guiTerminalSessionId: number;
  startedTs: number;
  endedTs: number | null;
  status: "in_progress" | "complete";
  promptPreview: string | null;
  files: Record<string, CockpitTurnFile>;
};

export type SessionActivity = {
  editingNowPath: string | null;
  currentTurnId: string | null;
  turns: CockpitTurn[];
};

export type HarnessGuiEvent = {
  version: number;
  eventType: HarnessEventType;
  taskPath: string | null;
  filePaths: string[];
  primaryPath: string | null;
  note: string | null;
  harnessSessionId: string | null;
  harnessSessionLabel: string | null;
  guiTerminalSessionId?: string | null;
  diffPayload?: BridgeDiffPayload;
};

export type TerminalSessionInfo = {
  id: number;
  cwd: string;
  shell: string;
};

export type TerminalOutputEvent = {
  sessionId: number;
  data: string;
};

export type TerminalExitEvent = {
  sessionId: number;
};

export type CockpitDiffSelection = {
  turnId: string;
  path: string;
};

// ---------------------------------------------------------------------------
// Review comments (T031)
// ---------------------------------------------------------------------------

export type ReviewComment = {
  id: string;
  turnId: string;
  filePath: string | null;   // null for "overall" comment
  lineStart: number | null;  // 1-indexed; null for overall
  lineEnd: number | null;
  body: string;
  createdTs: number;
  updatedTs: number;
};

// ---------------------------------------------------------------------------
// OpenTab — discriminated union
//
// Each tab variant has a `kind` field that is the reliable discriminant for
// render branches.
// ---------------------------------------------------------------------------

type BaseTab = {
  id: string;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  isDirty: boolean;
  language: string;
  isMarkdown: boolean;
  isImage: boolean;
  imageUrl: string | null;
  isReadOnly: boolean;
};

/** Normal workspace file opened from the project browser. Editable. */
export type ProjectFileTab = BaseTab & { kind: "project-file" };

/** Task artifact file (checklist, plan, trace) opened from the task explorer. Read-only. */
export type TaskArtifactTab = BaseTab & { kind: "task-artifact" };

/** Singleton live cockpit tab. Carries cockpit-specific content. */
export type LiveCockpitTab = BaseTab & {
  kind: "live-cockpit";
  cockpitTaskPath?: string;
  cockpitChecklistPath?: string;
  cockpitChecklistContent: string;
  cockpitTracePath?: string | null;
  cockpitTraceContent?: string | null;
};

/** Git HEAD vs working-tree diff tab for a specific file. */
export type GitDiffTab = BaseTab & { kind: "git-diff" };

/** Per-file agent diff tab opened from the cockpit turn timeline. */
export type AgentDiffTab = BaseTab & {
  kind: "agent-diff";
  agentDiffEdits: EditRecord[];
  agentDiffSelectedIndex: number | "total";
  agentDiffWindowStart: number;
};

export type OpenTab = ProjectFileTab | TaskArtifactTab | LiveCockpitTab | GitDiffTab | AgentDiffTab;

export type CreateEntryRequest = {
  parentPath: string;
  kind: "directory" | "md" | "txt";
  value: string;
};

export type DeleteEntryRequest = {
  parentPath: string;
  targetPath: string;
  kind: "file" | "directory";
};

export type ParsedChecklistItem = {
  text: string;
  checked: boolean | null;
  children: ParsedChecklistItem[];
  sourceIndex?: number;
  kind?: "item" | "group";
};

export type ParsedChecklistSection = {
  heading: string;
  body: string;
};

export type ParsedChecklistDocument = {
  intro: string;
  sections: ParsedChecklistSection[];
  whatsLeft: ParsedChecklistItem[];
  phases: ParsedChecklistItem[];
  outputs: ParsedChecklistItem[];
  narrativeSections: ParsedChecklistSection[];
  hasStructuredSurface: boolean;
};

export type ParsedTraceEntry = {
  heading: string;
  body: string;
  sourceIndex: number;
};

export type ParsedTraceDocument = {
  intro: string;
  entries: ParsedTraceEntry[];
  hasStructuredSurface: boolean;
};

export const SIDEBAR_VIEW_STORAGE_KEY = "repohub-gui.sidebar-view";
export const SIDEBAR_WIDTH_STORAGE_KEY = "repohub-gui.sidebar-width";
export const TERMINAL_HEIGHT_STORAGE_KEY = "repohub-gui.terminal-height";

export const HIDE_DONE_STORAGE_KEY = "repohub-gui.hide-done";
export const COCKPIT_RAIL_EXPANDED_STORAGE_KEY = "repohub-gui.cockpit-rail-expanded";
export const COCKPIT_RAIL_PANEL_STORAGE_KEY = "repohub-gui.cockpit-rail-panel";
export const COCKPIT_RAIL_WIDTH_STORAGE_KEY = "repohub-gui.cockpit-rail-width";
export const SIDEBAR_HIDDEN_STORAGE_KEY = "repohub-gui.sidebar-hidden";
export const LIVE_COCKPIT_TAB_ID = "task-cockpit:live";
