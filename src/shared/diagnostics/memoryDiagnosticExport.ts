import type { AboutInfo, MemorySnapshot } from "../diagnostics";
import { selectMemoryDisplay } from "./memoryDisplay";
import {
  MEMORY_OWNERSHIP_SCAN_LIMITS,
  memoryOwnershipForExport,
  type MemoryOwnershipStats,
} from "./memoryOwnership";

type MinimalPiRpcSession = {
  activityLog?: unknown[];
  isConnected?: boolean;
  isRunning?: boolean;
  activeQuestion?: unknown;
  error?: unknown;
  status?: string;
};

type MemoryDiagnosticLifecycleInput = {
  piRpcSessions: Record<string, MinimalPiRpcSession>;
  registeredCockpitSessionIds: number[];
  harnessSessionActivity: Record<number, unknown>;
  cockpitSessionRecords: Record<number, unknown>;
  diffRecordIds: string[];
  diffSessionIndex: Record<number, string[]>;
};

export type MemoryDiagnosticLifecycleStats = ReturnType<typeof getMemoryDiagnosticLifecycleStats>;

function topCounts(values: string[], limit = 12): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

function countNamed(values: string[], limit = 12): { value: string; count: number }[] {
  return topCounts(values, limit).map(({ name, count }) => ({ value: name, count }));
}

function estimatedActivityChars(entry: unknown): number {
  try {
    return JSON.stringify(entry).length;
  } catch {
    return 0;
  }
}

function sessionActivityType(entry: unknown): string {
  return typeof entry === "object" && entry && "type" in entry
    ? String((entry as { type?: unknown }).type ?? "unknown")
    : "unknown";
}

function summarizePiRpcSession(session: MinimalPiRpcSession, index: number) {
  const activityLog = session.activityLog ?? [];
  return {
    ordinal: index + 1,
    status: session.status ?? "unknown",
    isConnected: Boolean(session.isConnected),
    isRunning: Boolean(session.isRunning),
    hasActiveQuestion: Boolean(session.activeQuestion),
    hasError: Boolean(session.error),
    activityLogEntryCount: activityLog.length,
    activityLogEstimatedChars: activityLog.reduce<number>(
      (total, entry) => total + estimatedActivityChars(entry),
      0,
    ),
    activityLogTypeCounts: countNamed(activityLog.map(sessionActivityType), 8),
  };
}

export function getMemoryDiagnosticLifecycleStats(input: MemoryDiagnosticLifecycleInput) {
  const sessions = Object.values(input.piRpcSessions);
  const activityEntries = sessions.flatMap((session) => session.activityLog ?? []);
  return {
    piRpcSessionCount: sessions.length,
    connectedPiRpcSessions: sessions.filter((session) => session.isConnected).length,
    runningPiRpcSessions: sessions.filter((session) => session.isRunning).length,
    activeQuestionCount: sessions.filter((session) => session.activeQuestion).length,
    sessionsWithErrors: sessions.filter((session) => session.error).length,
    registeredCockpitSessionCount: input.registeredCockpitSessionIds.length,
    displayedPiTabCount: input.registeredCockpitSessionIds.length,
    harnessSessionActivityCount: Object.keys(input.harnessSessionActivity).length,
    cockpitSessionRecordCount: Object.keys(input.cockpitSessionRecords).length,
    diffRecordCount: input.diffRecordIds.length,
    diffSessionIndexCount: Object.keys(input.diffSessionIndex).length,
    activityLogEntryCount: activityEntries.length,
    activityLogEstimatedChars: activityEntries.reduce<number>(
      (total, entry) => total + estimatedActivityChars(entry),
      0,
    ),
    activityLogTypeCounts: countNamed(activityEntries.map(sessionActivityType)),
    statusCounts: countNamed(sessions.map((session) => session.status ?? "unknown")),
    sessionSummaries: sessions.map(summarizePiRpcSession),
  };
}

// Defense at the export boundary: older/native test payloads must not leak
// removed fields, including nested process records, into the v2 contract.
function footprintOnly(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(footprintOnly);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !/rss|resident/i.test(key))
        .map(([key, item]) => [key, footprintOnly(item)]),
    );
  }
  return value;
}

interface MemoryDiagnosticExportInput<Dom, Profiler, Webview> {
  about: AboutInfo;
  memory: MemorySnapshot;
  dom?: Dom | null;
  ownership?: MemoryOwnershipStats | null;
  profiler?: Profiler | null;
  webview?: Webview | null;
  generatedAt: string;
  generatedVia: "about-dialog" | "dev-bridge" | "script";
  profilerLimit?: number;
}

export function projectMemoryDiagnosticExport<Dom, Profiler, Webview>(
  input: MemoryDiagnosticExportInput<Dom, Profiler, Webview>,
) {
  const generatedAt = input.generatedAt;
  const diagnosticFootprintStatus =
    input.memory.diagnosticFootprintStatus ?? input.memory.footprintStatus;
  const diagnosticFootprintCaveat =
    diagnosticFootprintStatus === "available"
      ? "Helper footprint diagnostics were collected separately from the compact primary number."
      : diagnosticFootprintStatus === "not_applicable"
        ? "No WebKit GPU/Networking helper footprint processes were present when diagnostics ran."
        : `Helper footprint diagnostics are partial/unavailable (${diagnosticFootprintStatus || "unknown"}); primary compact footprint may still be valid.`;
  return {
    schemaVersion: "pivan.memory-diagnostic.v2",
    generatedAt,
    generatedVia: input.generatedVia,
    redactionPolicy: {
      promptsTranscriptsToolBodiesFileContents: "excluded",
      activityLog: "counts-and-estimated-character-size-only",
      ownership: "aggregate-counts-and-logical-UTF-16-character-slots-only",
      profilerMetadata: "bounded-and-redacted-by-ui-profiler",
      dom: "counts-classes-and-layout-boxes-only",
      paths: "about/workspace/repo identity paths may be included for operator attribution",
    },
    bounds: {
      profilerLimit: input.profilerLimit ?? null,
      domTopLimit: 12,
      ownershipScanLimits: MEMORY_OWNERSHIP_SCAN_LIMITS,
      rawPromptContentIncluded: false,
      rawTranscriptContentIncluded: false,
      rawToolContentIncluded: false,
      rawFileContentIncluded: false,
    },
    identity: {
      appName: input.about.appName,
      packageName: input.about.packageName,
      version: input.about.version,
      buildMode: input.about.buildMode,
      commitSha: input.about.commitSha,
      workspaceRoot: input.about.workspaceRoot,
      devInstanceId: input.about.devInstanceId,
      devPort: input.about.devPort,
      bridgePort: input.about.devBridgePort,
      os: input.about.os,
      arch: input.about.arch,
      pid: input.about.pid,
    },
    webview: input.webview ?? null,
    memory: footprintOnly(input.memory) as MemorySnapshot,
    dom: input.dom ?? null,
    ownership: memoryOwnershipForExport(input.ownership),
    profiler: input.profiler ?? null,
    interpretation: {
      primaryMetric: selectMemoryDisplay(input.memory)
        ? "backend + verified WebContent physical footprint"
        : "unknown; complete verified physical footprint unavailable",
      caveats: [
        diagnosticFootprintCaveat,
        "WebKit attribution uses the app PID-domain XPC services, validated before and after native footprint collection. Missing or changed ownership is unavailable, never an approximate total.",
        "Stable WebContent or GPU plateaus are not leak proof without repeated repro growth and settle windows.",
        "Ownership counters count logical UTF-16 slots, including aliases across owners/content/saved-content/hunks, not physical bytes or reachable heap. Truncated groups are lower bounds; null means not sampled. Open review tabs may intentionally outlive sessions. RPC counts cover JS-owned shared registrations/helper response waits/serialized mutation sessions only, not all SDK/native IPC or late native cleanup.",
        "Pi child buckets contain counts and identities only, separate from measured WebKit helpers; defunct children indicate reaping cleanup evidence.",
      ],
    },
  };
}
