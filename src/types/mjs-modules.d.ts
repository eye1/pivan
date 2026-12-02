declare module "*session_lifecycle_memory_profile.mjs" {
  export const classifyMemoryTrend: (...args: unknown[]) => {
    classification: string;
    reason: string;
    [key: string]: unknown;
  };
  export const formatSampleTable: (...args: unknown[]) => string;
  type DiagnosticBucket = { count: number | null };
  type FootprintBucket = DiagnosticBucket & { totalKb: number | null; largestKb: number | null };
  type DiagnosticInput = Record<string, unknown> | null;

  export function summarizeSample(raw: {
    label?: string;
    cycle?: number | null;
    phase?: string;
    settleMs?: number | null;
    capturedAt?: string;
    memory?: DiagnosticInput;
    dom?: DiagnosticInput;
    about?: DiagnosticInput;
  }): {
    label: string | undefined;
    cycle: number | null;
    phase: string | undefined;
    settleMs: number | null;
    capturedAt: string | undefined;
    build: {
      version: string | null;
      buildMode: string | null;
      commitSha: string | null;
      devInstanceId: string | null;
      devPort: number | null;
      devBridgePort: number | null;
      pid: number | null;
    };
    memory: {
      appIdentity: string | null;
      sampleId: string | null;
      measuredAtMs: number | null;
      attributionStatus: string;
      webContent: DiagnosticBucket;
      webKitGpu: DiagnosticBucket;
      webKitNetworking: DiagnosticBucket;
      directPiChildren: DiagnosticBucket;
      defunctDirectPiChildren: number | null;
      otherDirectChildren: DiagnosticBucket;
      footprint: {
        status: string;
        totalKb: number | null;
        appKb: number | null;
        helperStatus: string;
        ageMs: number | null;
        durationMs: number | null;
        webContent: FootprintBucket;
        webKitGpu: FootprintBucket;
        webKitNetworking: FootprintBucket;
      };
    };
    dom: {
      totalElements: number | null;
      hiddenElements: number | null;
      piSessions: { total: number | null; visible: number | null; hidden: number | null };
      cockpitActiveTab: string | null;
      tabPanels: number | null;
      editorSurfaces: number | null;
      gitDiffViewers: number | null;
    };
    lifecycle: {
      piRpcSessionCount: number | null;
      connectedPiRpcSessions: number | null;
      runningPiRpcSessions: number | null;
      activeQuestionCount: number | null;
      sessionsWithErrors: number | null;
      registeredCockpitSessionCount: number | null;
      displayedPiTabCount: number | null;
      cockpitSessionRecordCount: number | null;
      activityLogEntryCount: number | null;
      activityLogEstimatedChars: number | null;
    };
  };
  export function parseArgs(argv: string[]): Record<string, unknown>;
  export function runProfile(options: Record<string, unknown>): Promise<{
    ok: boolean;
    schemaVersion: string;
    samples: { label: string; phase?: string; settleMs: number | null }[];
    [key: string]: unknown;
  }>;
}

declare module "*memory_retention_smoke.mjs" {
  export function cockpitTabIndex(
    tab: string,
    present: { techSpec: boolean; friction: boolean; smoke: boolean },
  ): number;
  export function parseArgs(argv: string[]): Record<string, unknown>;
  export function runRetentionSmoke(options: Record<string, unknown>): Promise<{
    ok: boolean;
    schemaVersion: string;
    diffRequested: boolean;
    samples: { label: string; phase?: string; settleMs: number | null }[];
    [key: string]: unknown;
  }>;
}

declare module "*profiling_bridge.mjs" {
  export const DEFAULT_RUN_MS: number;
  export function integer(value: unknown, name: string, min?: number, max?: number): number;
  export function validateWorkload(options: Record<string, unknown>): void;
  export function reserveReport(path: string): (report: unknown) => void;
  export function createProfilingBridge(options: {
    port: unknown;
    expectedAppIdentity?: string;
    maxDurationMs?: number;
  }): {
    admit(): Promise<{ mode: "full"; resultCommands: true }>;
    command(payload: Record<string, unknown>): Promise<Record<string, unknown>>;
    hasText(selector: string, text: string): Promise<boolean>;
    wait(ms: number): Promise<void>;
    verifySample(sample: { memory: { appIdentity: unknown } }): void;
  };
}

declare module "*/scripts/dev_process_audit_lib.mjs" {
  export interface ProcessRow {
    pid: number;
    ppid: number;
    pgid: number;
    rssKb: number;
    etime: string;
    stat: string;
    command: string;
    cwd: string;
    ports: number[];
    kind?: string;
    worktree?: string;
  }

  interface GroupOptions {
    repoRoot?: string;
    worktreeRoot?: string;
    currentTaskId?: string;
    taskStates?: ReadonlyMap<string, { status: string; hasLock: boolean }>;
  }

  interface ProcessGroup {
    id: string;
    pgid: number;
    processes: (ProcessRow & { kind: string; worktree: string })[];
    taskIds: string[];
    worktrees: string[];
    ports: number[];
    rssKb: number;
  }

  interface ClassifiedGroup extends ProcessGroup {
    classification: "preserve" | "ambiguous" | "stale";
    reasons: string[];
  }

  export function parsePsOutput(stdout: string): ProcessRow[];
  export function parseLsofCwd(stdout: string): string;
  export function parseLsofListeningPorts(stdout: string): number[];
  export function processKind(process: Pick<ProcessRow, "command" | "cwd">): string;
  export function defaultRepositoriesRoot(): string;
  export function groupProcesses(processes: ProcessRow[], options?: GroupOptions): ProcessGroup[];
  export function classifyGroups(groups: ProcessGroup[], options?: GroupOptions): ClassifiedGroup[];
  export function cleanupPlan(
    groups: ClassifiedGroup[],
  ): { pid: number; pgid: number; signal: "TERM"; groupId: string }[];
}
