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

export type OpenSource = "project" | "task-artifact" | "task-cockpit";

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

export type AgentStatus = "busy" | "idle" | "retrying" | "awaiting-input" | "unknown";

export type HarnessEventType =
  | "session-ended"
  | "file-editing"
  | "file-edited"
  | "task-activated"
  | "agent-busy"
  | "agent-idle"
  | "agent-retrying"
  | "agent-awaiting-input";

export type BridgeDiffPayload = {
  before: string;
  after: string;
};

export type EditRecord = {
  ts: number;
  before: string;
  after: string;
};

export type TouchedFile = {
  path: string;
  ts: number;
  edits: EditRecord[];
};

export type HarnessGuiEvent = {
  version: number;
  eventType: HarnessEventType | (string & {});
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

export type OpenTab = {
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
  source: OpenSource;
  isReadOnly: boolean;
  cockpitTaskPath?: string;
  cockpitChecklistPath?: string;
  cockpitChecklistContent?: string;
  cockpitTracePath?: string | null;
  cockpitTraceContent?: string | null;
  // agent-diff tabs
  tabType?: "file" | "agent-diff";
  agentDiffEdits?: EditRecord[];
  agentDiffSelectedIndex?: number | "total";
  agentDiffWindowStart?: number;
};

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
export const FOLLOW_HARNESS_STORAGE_KEY = "repohub-gui.follow-harness";
export const HIDE_DONE_STORAGE_KEY = "repohub-gui.hide-done";
export type CockpitTurn = {
  turnId: string;                       // generated client-side at agent-buff
  guiTerminalSessionId: number;
  startedTs: number;
  endedTs: number | null;
  status: "in_progress" | "complete";
  promptPreview: string | null;         // optional: see Phase 2
  files: Record<string, CockpitTurnFile>;
};

export type CockpitTurnFile = {
  path: string;
  firstEditTs: number;
  lastEditTs: number;
  edits: EditRecord[];                  // oldest → newest, capped 20 (matches T020)
};

export type SessionActivity = {
  editingNowPath: string | null;
  currentTurnId: string | null;         // null when agent idle
  turns: CockpitTurn[];                 // newest first
};
