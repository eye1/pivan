import type { AvailableModel, PiResumeSessionSummary, TreeEntry } from "../../../types/piRpc";
import type { PiRpcToolInfoMap } from "../domain/toolMetadata";
import type { ContextUsageReads, UsageIdentity } from "../domain/responseValidity";
import type { SessionFacts } from "./facts";
import type { PiSessionUsage } from "../../../shared/piSessionStatus";

export type CommandEntry = { name: string; description: string; source: string };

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
  contextUsageInvalidated(sessionId: string): boolean;
  refreshSnapshot(sessionId: string): number;
  refreshStats(sessionId: string): void;
  refreshCommands(sessionId: string): void;
  refreshSettings(sessionId: string): void;
  probeState(sessionId: string): { requestId: string; sent: Promise<void> };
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
  reconcileReady(sessionId: string, excluded: string[] | undefined, onIdle: boolean): Promise<void>;
  receiptUnavailable(cockpitSessionId: number): void;
  gitEnabled(): boolean;
  startGitSync(): Promise<string>;
  flushGitSync(sessionId: string): void;
  gitSucceeded(message: string): void;
  gitFailed(error: unknown): void;
}

export interface SessionClock {
  now(): number;
  timeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
  interval(callback: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
  scheduleStreamFlush(callback: () => void): () => void;
}

export function createSessionEventMemory() {
  return {
    toolInfoMap: new Map() as PiRpcToolInfoMap,
    contextUsageReads: { after: null, latest: 0, latestState: 0 } as ContextUsageReads,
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
    usageIdentity: null as UsageIdentity | null,
    usageDisconnected: false,
    contextIdentityPending: false,
    turnCountAfter: null as number | null,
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
  facts: SessionFacts;
  present(fact: SessionPresentation): void;
  effects: SessionEffects;
  clock: SessionClock;
}
