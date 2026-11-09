import type { AvailableModel, PiResumeSessionSummary, TreeEntry } from "../../../types/piRpc";
import type { PiRpcDiffPayload } from "../../../types/piRpcDiff";
import type { PiRpcToolInfoMap } from "../domain/toolMetadata";
import type { SessionFacts } from "./facts";
import type { PiSessionUsage } from "../../../shared/piSessionStatus";

export type CommandEntry = { name: string; description: string; source: string };

/** Presentation facts, plus acknowledgments of existing user-requested RPC commands.
 * No React setters, DOM handles or UI navigation authority enter the workflow.
 */
export type SessionPresentation =
  | {
      kind: "currentThinkingLevel" | "confirmedSessionName" | "compactionLabel";
      value: string | null;
    }
  | { kind: "currentModel"; value: string | null; contextWindow: number | null }
  | { kind: "contextPct" | "sessionCost" | "turnCount"; value: number }
  | { kind: "sessionUsage"; value: PiSessionUsage | null; sessionPath?: string | null }
  | {
      kind: "sessionCompactionCount" | "sessionUserMessageCount";
      value: number | null;
      sessionPath?: string | null;
    }
  | { kind: "availableModels"; value: AvailableModel[] }
  | { kind: "rpcCommands" | "workspaceCommands"; value: CommandEntry[] }
  | { kind: "resumeSessions"; value: PiResumeSessionSummary[] }
  | { kind: "inputText"; value: string }
  | { kind: "settings"; value: Record<string, unknown> }
  | { kind: "settingChanged"; key: string; value: unknown }
  | { kind: "treeEntries"; value: TreeEntry[] }
  | { kind: "isCompacting"; value: boolean }
  | { kind: "thinkingCapabilitiesRequested"; value: string | null }
  | { kind: "sessionNameChanging" | "focusInput" };

export interface SessionEffects {
  /** Reads the sole rendered owner only when seeding a new subscription lifetime. */
  contextUsageInvalidated(sessionId: string): boolean;
  refreshSnapshot(sessionId: string): number;
  refreshStats(sessionId: string): void;
  refreshCommands(sessionId: string): void;
  refreshSettings(sessionId: string): void;
  probeState(sessionId: string): { requestId: string; sent: Promise<void> };
  canonicalPath(path: string): string;
  diffRecordId(
    sessionId: number,
    toolCallId: string | undefined,
    path: string,
    payload?: PiRpcDiffPayload,
  ): string;
  processPiRpcFileEdited(payload: {
    sessionId: number;
    filePath: string;
    diffPayload: PiRpcDiffPayload;
    rpcSessionId?: string;
    toolCallId?: string;
    toolName?: string;
  }): void;
  processGuidedTaskCreationEvidence(payload: {
    sessionId: number;
    rpcSessionId: string;
    toolName: string;
    toolInput: unknown;
    resultContent: string;
    isError: boolean;
  }): void;
  persistKanbanSchedulerSessionCost(payload: {
    cockpitSessionId: number;
    rpcSessionId: string;
    cost: number;
  }): void;
  persistGuidedCreatePlanningSessionCost(payload: {
    cockpitSessionId: number;
    rpcSessionId: string;
    cost: number;
  }): void;
  reconcileReceipts(
    cockpitSessionId: number,
    sessionId: string,
    excluded?: string[],
  ): Promise<{ capable: boolean; outstanding: boolean }>;
  reconcileReady(sessionId: string, excluded?: string[]): Promise<void>;
  receiptUnavailable(cockpitSessionId: number): void;
  gitEnabled(): boolean;
  startGitSync(): Promise<string>;
  flushGitSync(sessionId: string): void;
  gitSucceeded(message: string): void;
  gitFailed(error: unknown): void;
}

/** Handles stay opaque; the browser adapter or a deterministic clock owns them. */
export interface SessionClock {
  now(): number;
  timeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
  interval(callback: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
  frame?: (callback: () => void) => unknown;
  cancelFrame(handle: unknown): void;
}

/** Retained by the owning panel across effect reconnections, as before extraction. */
export function createSessionEventMemory() {
  return {
    toolInfoMap: new Map() as PiRpcToolInfoMap,
    seenFileEditedRecordIds: new Set<string>(),
    // IO correlation survives effect reconnection; Redux alone owns displayed validity.
    contextUsageReads: { after: null as number | null, latest: 0, latestState: 0 },
  };
}
export type SessionEventMemory = ReturnType<typeof createSessionEventMemory>;

export function createSessionRoutingState(memory = createSessionEventMemory()) {
  return {
    ...memory,
    turnActive: false,
    turnIdleSettled: false,
    pendingKanbanCostRefresh: false,
    compactionActive: false,
    compactionReason: null as string | null,
    lastCompactionSequence: -1,
    usageIdentity: null as { id: string | null; path: string | null } | null,
    usageDisconnected: false,
    contextIdentityPending: false,
  };
}
export type SessionRoutingState = ReturnType<typeof createSessionRoutingState>;

export interface SessionEventContext {
  observations?: {
    liveness: import("../../../shared/schedulerObservations").JobObserver;
  };
  sessionId: string;
  cockpitSessionId: number | null;
  compactionRequests?: import("../../../shared/pi").CompactionRequestTracker;
  takePromptPreview(): string | null;
  facts: SessionFacts;
  present(fact: SessionPresentation): void;
  effects: SessionEffects;
  clock: SessionClock;
}
