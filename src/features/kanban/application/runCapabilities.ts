import type { KanbanMetadata, KanbanHitlGates } from "../../../shared/kanban";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { KanbanTask, TaskStartClaim } from "../domain/runContract";
import type {
  BuildKanbanSchedulerFilesInput,
  BuiltKanbanSchedulerFiles,
} from "../domain/schedulerTypes";
import type {
  KanbanStartHitlGates,
  KanbanStartSessionOverrides,
  KanbanStartNavigationOptions,
} from "../domain/startIntent";

export type KanbanStartRequest = {
  task: KanbanTask;
  hitlGates?: Partial<KanbanStartHitlGates> | null;
  sessionOverrides?: KanbanStartSessionOverrides | null;
  navigation?: KanbanStartNavigationOptions;
  guidedReady?: { rpcSessionId: string; eventId: string };
  successorRequestId?: string;
  repairStartKey?: string;
  taskStartClaim?: TaskStartClaim;
  origin?: "start-dialog";
};
export type SideSessionInput = { task: KanbanTask; claim: TaskStartClaim } & (
  { action: "review"; request: string } | { action: "friction" }
);

export const sideSessionDisplay = {
  review: { displayType: "reviewer", label: "Review" },
  friction: { displayType: "friction", label: "Friction" },
} as const;

type AdmissionResult = { status: string; taskPath?: string; message?: string };
type Model = { provider: string; id: string };
export type KanbanSessionOperations = {
  startInput(sessionId: string, input: string): Promise<void>;
  readCurrentModel(sessionId: string): Promise<Model | null>;
  setModel(sessionId: string, model: Model): Promise<void>;
  setExplicitModel(sessionId: string, model: Model): Promise<void>;
  setExplicitThinking(sessionId: string, level: string): Promise<void>;
  setSessionName(sessionId: string, name: string): Promise<void>;
  readSessionName(sessionId: string): Promise<string | null>;
};
type PreferenceResult = { applied: boolean; warning: string | null };
type ShellContext = {
  workspaceRoot?: string | null;
  epicId?: string | null;
  epicPath?: string | null;
  taskId?: string | null;
  taskPath?: string | null;
};
type PromptIdentity = { taskId: string; runId: string };
export type KanbanRunCapabilities = {
  files: {
    read(path: string): Promise<string>;
    write(path: string, content: string, expectedContent?: string): Promise<unknown>;
    create(parent: string, name: string, content: string): Promise<unknown>;
    scan(freshTaskPaths: string[]): Promise<{ epics: { tasks: KanbanTask[] }[] } | null>;
  };
  admission: {
    claim(taskPath: string, releaseToken?: string): Promise<string>;
    ready(
      sessionId: string,
      eventId: string,
      operation: "verify" | "finish",
      outcome?: string,
    ): Promise<AdmissionResult & { implementationOverrides?: KanbanStartSessionOverrides }>;
    successor(
      id: string,
      operation: "verify" | "begin" | "finish",
      outcome?: string,
    ): Promise<AdmissionResult>;
    start(
      claim: TaskStartClaim,
      operation: "verify" | "finish",
      outcome?: string,
    ): Promise<AdmissionResult & { selection?: KanbanStartSessionOverrides }>;
  };
  sessions: KanbanSessionOperations & {
    buildPath(taskPath: string, runId: string, attempt: number): Promise<string>;
    resolvePath(path: string | null | undefined): Promise<string | null>;
    loadActivity(path: string): Promise<{
      entries: PiRpcActivityEntry[];
      activityRange?: import("../../../shared/piActivity").PiSessionActivityRange | null;
      savedSettings?: { model: Model | null; thinkingLevel: string | null };
    }>;
    input(sessionId: string, input: string): Promise<void>;
    start(
      sessionId: string,
      cwd?: string,
      options?: {
        sessionPath?: string;
        freshConversation?: boolean;
        taskGuidanceRole?: "task-worker";
        displayType?: import("../../../shared/piSessionIdentity").PiSessionDisplayType;
        sessionContext?: ShellContext;
        successorRequestId?: string;
        repairStartKey?: string;
        taskStartClaim?: TaskStartClaim;
      },
    ): Promise<number>;
  };
  preferences: {
    restoreResume(input: {
      sessionId: string;
      savedSettings?: { model: Model | null; thinkingLevel: string | null };
      defaultModel: Model | null | undefined;
      defaultThinking: string | null | undefined;
    }): Promise<void>;
    defaultModel(): Model | null | undefined;
    defaultThinking(): string | null | undefined;
    modelLabel(model: Model): string;
    applyModel(input: {
      sessionId: string;
      defaultModel: Model | null | undefined;
    }): Promise<PreferenceResult & { modelLabel: string | null }>;
    applyThinking(input: {
      sessionId: string;
      requestedLevel: string;
      requestLabel: string;
      modelLabel: string;
    }): Promise<PreferenceResult>;
    applyDefaultThinking(input: {
      sessionId: string;
      defaultLevel: string | null | undefined;
      modelLabel: string;
    }): Promise<PreferenceResult>;
  };
  codecs: {
    assertStarted(content: string, expectedContent: string): void;
    assertFinalized(content: string): void;
    buildFiles(input: BuildKanbanSchedulerFilesInput): BuiltKanbanSchedulerFiles;
    traceCheckpoint(existing: string, timestamp: string, summary: string): string;
    reconciliation(input: {
      task: KanbanTask;
      timestamp: string;
      resumePrompt?: string;
    }): { lastOutcome: string } | null;
    normalizeGates(gates: Partial<KanbanHitlGates> | null | undefined): KanbanStartHitlGates;
    dispatcherPrompt(input: {
      task: KanbanTask;
      metadata: KanbanMetadata | null;
      runId: string;
      hitlGates: KanbanStartHitlGates;
    }): Promise<string>;
    sideSessionPrompt(input: SideSessionInput): Promise<string>;
    shellContext(task: KanbanTask): ShellContext;
    parseMetadata(content: string | null): KanbanMetadata | null;
    prompts: {
      preflightResume(input: PromptIdentity): Promise<string>;
      runningResume(
        input: PromptIdentity & { cockpitSessionId: number; rpcSessionId: string },
      ): Promise<string>;
      interruptedResume(input: PromptIdentity): Promise<string>;
      cleanResume(input: {
        taskId: string;
        rpcSessionId: string;
        sessionPath: string;
        autoPromptSent: boolean;
      }): Promise<string>;
    };
  };
  facts: {
    refreshWorkspace(): Promise<unknown>;
    refreshArtifacts(cockpitSessionId: number, filePaths: string[]): Promise<unknown>;
    connecting(rpcSessionId: string): void;
    registerSession(input: {
      rpcSessionId: string;
      cockpitSessionId: number;
      label: string;
      task: KanbanTask;
      runId: string;
    }): boolean;
    registerSideSession(input: {
      displayType: "reviewer" | "friction";
      rpcSessionId: string;
      cockpitSessionId: number;
      label: string;
      task: KanbanTask;
    }): void;
    activateTask(cockpitSessionId: number, taskPath: string): Promise<unknown>;
    initialPrompt(input: {
      sessionId: string;
      text: string;
      source: "kanban-dispatcher" | "manual";
      runId?: string;
      taskPath: string;
      cockpitSessionId: number;
    }): void;
    running(rpcSessionId: string): void;
    history(input: {
      rpcSessionId: string;
      cockpitSessionId: number;
      sessionPath: string;
      entries: PiRpcActivityEntry[];
      activityRange?: import("../../../shared/piActivity").PiSessionActivityRange | null;
    }): void;
    userInput(rpcSessionId: string, text: string): void;
    error(message: string | null): void;
  };
  runtimeVersion(): Promise<string | null>;
  clock: {
    timestamp(): string;
    runId(): string;
    uniqueSuffix(): string;
    implementationStartedAt(): string;
  };
  formatError(error: unknown, context: string): string;
};
