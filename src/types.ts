import type { WorkspaceSelectionDiagnostics } from "./types/workspaceSelectionDiagnostics";

export type SidebarView = "project" | "tasks" | "diff" | "pi-sessions";
export type MarkdownMode = "source" | "preview";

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

type WorkspaceMarkerStatus = {
  label: string;
  path: string;
  kind: "file" | "directory" | string;
  exists: boolean;
};

export type WorkspaceValidationResult = {
  path: string;
  valid: boolean;
  markers: WorkspaceMarkerStatus[];
  errors: string[];
};

export type WorkspaceSetupState = {
  selectionDiagnostics?: WorkspaceSelectionDiagnostics;
  hasWorkspace: boolean;
  workspaceRoot: string | null;
  validation: WorkspaceValidationResult | null;
  recommendedPath: string;
  cloneRemote: string;
  cloneCommand: string[];
};

export type PivanWorktreeRootInfo = {
  root: string;
};

export type WorkspaceClonePlan = {
  remote: string;
  targetPath: string;
  parentPath: string;
  command: string[];
  canClone: boolean;
  targetExists: boolean;
  errors: string[];
};

export type WorkspaceCloneResult = {
  targetPath: string;
  selected: boolean;
  validation: WorkspaceValidationResult;
  workspace: WorkspaceSummary | null;
};

export type WorkspaceScaffoldPlan = {
  targetPath: string;
  parentPath: string;
  canCreate: boolean;
  targetExists: boolean;
  targetEmpty: boolean;
  fileCount: number;
  directoryCount: number;
  entries: Array<{
    path: string;
    kind: "file" | "directory" | string;
  }>;
  errors: string[];
};

export type PrerequisiteCheckResult = {
  id: string;
  title: string;
  severity: "required" | "warning";
  status: "passed" | "failed" | "warning" | "pending";
  explanation: string;
  command: string | null;
  outputSummary: string | null;
  remediationCommand: string | null;
  docsUrl: string | null;
  retryable: boolean;
};

export type PrerequisiteCheckReport = {
  checks: PrerequisiteCheckResult[];
  setupLog: string[];
};

export type PiReadinessReport = {
  status: "missing" | "rpc-failed" | "no-model" | "ready" | "degraded" | "unknown";
  summary: string;
  piPath: string | null;
  version: string | null;
  selectedModel: string | null;
  modelCount: number;
  agentDir: string;
  smokeCommand: string | null;
  activePiSource?: "bundled" | "system" | string;
  bundledPiPath?: string | null;
  bundledPiVersion?: string | null;
  systemPiPath?: string | null;
  systemPiVersion?: string | null;
  nodePath?: string | null;
  nodeVersion?: string | null;
  npmRuntimeRole?: string;
  checks: PrerequisiteCheckResult[];
  setupLog: string[];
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

export type KanbanGuardrailStatus =
  | "not-required"
  | "not-started"
  | "running"
  | "passed"
  | "failed"
  | "skipped"
  | "needs-operator";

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
  | "Intake"
  | "Coding"
  | "QA"
  | "Review/PR"
  | "Integrate"
  | "Done"
  | "Cancelled";

export type KanbanTransition = {
  at: string | null;
  phase?: string | null;
  fromLane: string | null;
  toLane: string | null;
  reason: string | null;
  evidence?: string | null;
  nextAction?: string | null;
};

export type KanbanPullRequest = {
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

export type KanbanRemoteCiRequest = {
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
};

export type KanbanRemoteCiRunHistory = {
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
  /** T147 — absent in older kanban.json files and normalized to false */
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

export type KanbanMetadata = {
  schemaVersion: 1;
  /** Workspace-relative declaration only; native consent is separate. */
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
  /** Sole persisted execution-start instant; absent/null means unknown legacy history. */
  implementationStartedAt?: string | null;
  planningSessionCostUsd?: number | null;
  warnings: string[];
  historicalExecutionEvidence: KanbanHistoricalExecutionEvidence[];
  remoteCi?: KanbanRemoteCi;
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

export type GitChangedFile = {
  path: string;
  repoRelativePath: string;
  status: string;
};

type GitRootKind = "harness-control" | "canonical-clone" | "feature-worktree" | "external-local";

export type GitRepoStatus = {
  repoRoot: string;
  displayName: string;
  rootKind: GitRootKind;
  rootKindLabel: string;
  repoName: string | null;
  worktreeName: string | null;
  branch: string | null;
  upstream: string | null;
  aheadBy: number | null;
  behindBy: number | null;
  files: GitChangedFile[];
};

export type MultiRepoGitStatus = GitRepoStatus[];

export type AgentStatus = "busy" | "idle" | "unknown";

export type EditSource = "pi-rpc" | "pi-rpc-tool-result-diff";

type EditHunk = {
  toolCallId?: string;
  toolName?: string;
  path: string;
  beforeStartLine: number | null;
  beforeEndLine: number | null;
  afterStartLine: number | null;
  afterEndLine: number | null;
  oldText: string;
  newText: string;
  matchStatus?: "exact" | "missing" | "ambiguous" | "not-applied" | "write" | string;
};

export type PiRpcDiffPayload = {
  before: string;
  after: string;
  source?: EditSource;
  toolCallId?: string;
  toolName?: string;
  hunks?: EditHunk[];
};

export type EditRecord = {
  ts: number;
  before: string;
  after: string;
  diffRecordId?: DiffRecordId;
  source?: EditSource;
  toolCallId?: string;
  toolName?: string;
  hunks?: EditHunk[];
};

type DiffRecordId = string;

export type DiffRecordSource =
  | "git-working-tree"
  | "pi-rpc-tool-result-diff"
  | "pi-rpc-write-finalizer"
  | "pi-rpc-input-preview";

export type DiffRecord = {
  id: DiffRecordId;
  source: DiffRecordSource;
  path: string;
  createdTs: number;
  before: string;
  after: string;
  sessionId?: number;
  rpcSessionId?: string;
  turnId?: string;
  toolCallId?: string;
  toolName?: string;
  hunks?: EditHunk[];
  meta?: {
    isNewFile?: boolean;
    isDeleted?: boolean;
    notice?: string | null;
  };
};

export type CockpitTurnFile = {
  path: string;
  firstEditTs: number;
  lastEditTs: number;
  edits: EditRecord[];
};

export type CockpitSessionFile = {
  path: string;
  firstEditTs: number;
  lastEditTs: number;
  edits: EditRecord[];
  editCount: number;
  hasWrite: boolean;
  hasNewFile: boolean;
  hasDelete: boolean;
  hunkCount: number;
};

export type CockpitTurn = {
  turnId: string;
  cockpitSessionId: number;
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

export type CockpitDiffSelection = {
  path: string;
};

// OpenTab — discriminated union
//
// Each tab variant has a `kind` field that is the reliable discriminant for
// render branches.

type BaseTab = {
  sourceCheckout?: string;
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
/** @public OpenTab discriminant */
export type ProjectFileTab = BaseTab & { kind: "project-file" };

/** Task artifact file (checklist, plan, trace) opened from the task explorer. Read-only. */
/** @public OpenTab discriminant */
export type TaskArtifactTab = BaseTab & { kind: "task-artifact" };

/** Singleton live cockpit tab. Marker shape only — content is in sessionsSlice (T057). */
export type LiveCockpitTab = BaseTab & {
  kind: "live-cockpit";
};

/** Git HEAD vs working-tree diff tab for a specific file. */
/** @public OpenTab discriminant */
export type GitDiffTab = BaseTab & { kind: "git-diff" };

/** Per-file agent diff tab opened from the cockpit turn timeline. */
export type AgentDiffTab = BaseTab & {
  kind: "agent-diff";
  agentDiffEdits: EditRecord[];
  agentDiffSelectedIndex: number | "total";
  agentDiffWindowStart: number;
};

export type OpenTab = ProjectFileTab | TaskArtifactTab | LiveCockpitTab | GitDiffTab | AgentDiffTab;

type TabEditorPosition = {
  lineNumber: number;
  column: number;
};

type TabEditorSelection = {
  selectionStartLineNumber: number;
  selectionStartColumn: number;
  positionLineNumber: number;
  positionColumn: number;
};

export type TabEditorViewState = {
  position: TabEditorPosition | null;
  selection: TabEditorSelection | null;
  scrollTop: number;
  scrollLeft: number;
  markdownPreviewScrollTop: number;
  markdownPreviewScrollLeft: number;
  monacoViewState: unknown | null;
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

export const LIVE_COCKPIT_TAB_ID = "task-cockpit:live";
