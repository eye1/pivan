import type { KanbanHitlGates } from "../../../shared/kanban";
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

export type KanbanStartHitlGates = Required<KanbanHitlGates>;

/** GUI-only Start intent; never serialized into task metadata or prompts. */
export type KanbanStartNavigationOptions = {
  stayInKanban?: boolean;
};

export type KanbanStartSessionOverrides = {
  model?: { provider: string; id: string } | null;
  thinkingLevel?: string | null;
};

export const DEFAULT_HITL_GATES: KanbanStartHitlGates = {
  qaManualSmoke: false,
  reviewPr: false,
  deployRelease: false,
};

export type KanbanSchedulerUpdateRequest = {
  runState: KanbanSchedulerRunState;
  runId: string;
  attempt: number;
  controller: string;
  taskPath?: string | null;
  version?: string | null;
  piSession?: string | null;
  /** Explicit launch fact, not a generic scheduler update or session resume. */
  implementationStartedAt?: string;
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
  request: KanbanSchedulerUpdateRequest;
  timestamp: string;
};

export type BuiltKanbanSchedulerFiles = {
  kanbanContent: string;
  traceContent: string;
};
