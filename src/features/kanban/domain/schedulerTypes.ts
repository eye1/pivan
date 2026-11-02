import type { KanbanStartHitlGates } from "./startIntent";
import type { KanbanTask as TaskSummary } from "./runContract";

export const KANBAN_SCHEDULER_RUN_STATES = [
  "idle",
  "queued",
  "preflight",
  "starting",
  "running",
  "pausing",
  "stopping",
  "handoff-writing",
  "succeeded",
  "blocked",
  "needs-operator",
  "failed",
  "timeout",
  "cancelled",
] as const;

export type KanbanSchedulerRunState = (typeof KANBAN_SCHEDULER_RUN_STATES)[number];

export const DEFAULT_HITL_GATES: KanbanStartHitlGates = {
  qaManualSmoke: false,
  reviewPr: false,
  deployRelease: false,
};

type KanbanSchedulerUpdateRequest = {
  runState: KanbanSchedulerRunState;
  runId: string;
  attempt: number;
  controller: string;
  taskPath?: string | null;
  version?: string | null;
  piSession?: string | null;
  /** Explicit launch fact, not a generic scheduler update or session resume. */
  implementationStartedAt?: string;
  /** Supplied only by confirmed Start or explicit exact-session Resume. */
  firstImplementationPivanVersion?: string | null;
  piSessionName?: string | null;
  piSessionPath?: string | null;
  continuationOf?: string | null;
  executionModel?: string | null;
  lastHeartbeat?: string | null;
  pauseRequested?: boolean;
  stopRequested?: boolean;
  stopReason?: string | null;
  lastOutcome?: string | null;
  nextAction: string;
  resumePrompt: string;
  evidence: string;
  traceSummary: string;
  hitlGates?: Partial<KanbanStartHitlGates> | null;
};

export type EffectiveSchedulerRequest = KanbanSchedulerUpdateRequest & {
  terminalSubstate?: string;
};

export type BuildKanbanSchedulerFilesInput = {
  task: TaskSummary;
  existingKanbanContent: string | null;
  existingTraceContent: string;
  /** Retained compatibility input; ignored for lifecycle/worker admission. */
  terminalReadinessContent?: string | null;
  request: KanbanSchedulerUpdateRequest;
  timestamp: string;
};

export type BuiltKanbanSchedulerFiles = {
  kanbanContent: string;
  traceContent: string;
};
