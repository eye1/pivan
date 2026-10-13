import type { AboutInfo } from "../services/about";
import type { MemorySnapshot } from "../services/workspace";
import type { UiProfilerSummary } from "./uiResponsivenessProfiler";
import type { WebviewOriginIdentity } from "./webviewOrigin";
import { projectMemoryDiagnosticExport } from "../shared/diagnostics/memoryDiagnosticExport";
import { sessionShellLifetime } from "./sessionShellLifetime";
import {
  projectMemoryOwnership,
  type MemoryOwnershipInput,
  type MemoryOwnershipStats,
} from "../shared/diagnostics/memoryOwnership";
import { getPiRpcListenerCounts } from "../services/piRpcEvents";
import { getPiRpcPendingResponseWaitCount } from "../services/piRpc";
import { getPiRpcPendingMutationSessionCount } from "../services/piRpcMutations";

/** Sample once on explicit export; retains no extra buffer/request references. */
export function getMemoryDiagnosticOwnershipStats(input: MemoryOwnershipInput) {
  return projectMemoryOwnership(input, {
    ...getPiRpcListenerCounts(),
    pendingResponseWaits: getPiRpcPendingResponseWaitCount(),
    pendingMutationSessions: getPiRpcPendingMutationSessionCount(),
  });
}

export interface MemoryDiagnosticExportInput<Dom> {
  about: AboutInfo;
  memory: MemorySnapshot;
  dom?: Dom | null;
  ownership?: MemoryOwnershipStats | null;
  profiler?: UiProfilerSummary | null;
  webview?: WebviewOriginIdentity | null;
  generatedAt?: string;
  generatedVia: "about-dialog" | "dev-bridge" | "script";
  profilerLimit?: number;
}

export function buildMemoryDiagnosticExport<Dom>(input: MemoryDiagnosticExportInput<Dom>) {
  return projectMemoryDiagnosticExport({
    ...input,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    sessionShellLifetime: sessionShellLifetime.sample(),
  });
}
