import { invoke } from "@tauri-apps/api/core";
import type { PiRpcShellContext } from "./piRpc";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import type { PiTimingBaseline } from "../shared/piSessionTiming";
import type { PiResponseMeasurement } from "../shared/piResponseMeasurement";
import type { SidebarView } from "../types";
import type { CockpitRailPanel } from "../store/slices/uiPrefsSlice";
import { taskCreatedSnapshot } from "./taskCreated";
import { pendingTaskReady } from "./taskReady";

import type { RecoveryEffectsFence } from "../shared/piRecovery";
export type { RecoveryEffectsFence } from "../shared/piRecovery";
export async function captureRecoveryEffectsFence(
  sessionId: string,
): Promise<RecoveryEffectsFence> {
  const publications = await taskCreatedSnapshot(sessionId);
  const ready = publications.capable ? await pendingTaskReady(sessionId) : [];
  return {
    publications: publications.receipts.map((receipt) => receipt.eventId),
    ready: ready.map((request) => request.eventId),
  };
}

export interface RecoveryLease {
  document: number;
  workspaceEpoch: number;
}
export interface RecoveryCheckpoint {
  schemaVersion: 1;
  epicId: string | null;
  taskPath: string | null;
  sessionId: string | null;
  surface: "kanban" | "editor" | "cockpit";
  sidebarView?: SidebarView | null;
  filesSubtab?: "workspace" | "sources" | null;
  cockpitPanel?: CockpitRailPanel | null;
  timings?: PiTimingBaseline[];
  recents: Array<{
    path: string;
    source: "project" | "task-artifact";
    position: { scrollTop: number; cursorLine: number; cursorColumn: number } | null;
  }>;
}
export interface RecoveryBootstrap {
  backendId: string;
  workspaceRoot: string;
  lease: RecoveryLease;
  checkpoint: RecoveryCheckpoint | null;
}
export interface RecoverySession {
  sessionId: string;
  cockpitSessionId: number;
  context: PiRpcShellContext | null;
}
export interface RecoveryAttachment {
  measurement?: PiResponseMeasurement | null;
  stats?: { sessionId?: string; sessionFile?: string; cost?: number; tokens?: unknown } | null;
  sequence: number;
  runtime: {
    sessionFile: string;
    sessionId?: string;
    sessionName?: string;
    isStreaming: boolean;
    isCompacting: boolean;
    pendingMessageCount: number;
    model?: { provider: string; id: string; contextWindow?: number };
    thinkingLevel?: string;
  };
  history: {
    sessionPath: string;
    entries: PiRpcActivityEntry[];
    editEntries?: PiRpcActivityEntry[];
  };
  partial: { content?: Array<{ type: string; text?: string; thinking?: string }> } | null;
  tools: Array<{ toolCallId: string; toolName?: string; args?: unknown; partialResult?: unknown }>;
  question: {
    id: string;
    method: string;
    title?: string;
    options?: string[];
    message?: string;
  } | null;
  compacting: boolean;
  running: boolean;
}
export const admitMemoryReset = (
  lease: RecoveryLease,
  sampleId: string,
  measuredAtMs: number,
  below: boolean,
) => invoke<boolean>("frontend_recovery_memory_attempt", { lease, sampleId, measuredAtMs, below });
export const beginFrontendRecovery = () => invoke<RecoveryBootstrap>("frontend_recovery_begin");
export const saveFrontendRecovery = (
  lease: RecoveryLease,
  revision: number,
  checkpoint: RecoveryCheckpoint,
) => invoke<void>("frontend_recovery_save", { lease, revision, checkpoint });
export const listFrontendRecovery = (lease: RecoveryLease) =>
  invoke<RecoverySession[]>("frontend_recovery_inventory", { lease });
export const attachFrontendRecovery = (lease: RecoveryLease, sessionId: string) =>
  invoke<RecoveryAttachment>("frontend_recovery_attach", { lease, sessionId });
