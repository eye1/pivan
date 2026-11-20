declare module "*session_lifecycle_memory_profile.mjs" {
  export const classifyMemoryTrend: (...args: unknown[]) => {
    classification: string;
    reason: string;
    [key: string]: unknown;
  };
  export const formatSampleTable: (...args: unknown[]) => string;
  // Legacy/native diagnostic shapes are projected and checked at runtime.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export const summarizeSample: (...args: unknown[]) => any;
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
