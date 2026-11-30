import type { WorkspaceSelectionDiagnostics } from "../types/workspaceSelectionDiagnostics";

interface MemoryProcessBucket {
  count: number;
}

interface MemoryFootprintBucket {
  count: number;
  totalKb: number | null;
  largestKb: number | null;
}

interface MemoryProcessSummary {
  pid: number;
  ppid: number;
  footprintKb: number | null;
  processIdentity: string | null;
  elapsedSeconds: number | null;
  stat: string;
  commandBasename: string;
}

interface MemoryProcessDetails {
  webContent: MemoryProcessSummary[];
  webKitGpu: MemoryProcessSummary[];
  webKitNetworking: MemoryProcessSummary[];
  directPiChildren: MemoryProcessSummary[];
  otherDirectChildren: MemoryProcessSummary[];
  defunctDirectChildren: MemoryProcessSummary[];
}

export interface MemoryHistory {
  appIdentity: string | null;
  revision: number;
  samples: {
    sampleId: string;
    valueKb: number;
    backendKb?: number;
    frontendKb?: number;
    collectedAtMs: number;
  }[];
  reloads: { sequence: number; atMs: number }[];
}

export type PiMemoryUnavailableReason =
  "process-limit" | "process-table" | "app-identity" | "overflow";

export interface PiMemoryObservation {
  scope: "pi-and-tools" | "pi-only";
  status: "available" | "unavailable";
  totalKb: number | null;
  processCount: number;
  skippedCount?: number;
  reason?: PiMemoryUnavailableReason | null;
  measuredAtMs: number | null;
  appIdentity: string | null;
  durationMs?: number;
}

export interface MemorySnapshot {
  /** Independent CLI observation; never included in primary totals/history. */
  piMemory?: PiMemoryObservation;
  /** Authoritative current-native cut, not fresh observations for reset policy. */
  history?: MemoryHistory | null;
  appPid: number;
  appIdentity: string | null;
  attributionStatus: string;
  sampleId: string | null;
  measuredAtMs: number | null;
  webContentCount: number;
  webContent: MemoryProcessBucket;
  webKitGpu: MemoryProcessBucket;
  webKitNetworking: MemoryProcessBucket;
  directPiChildren: MemoryProcessBucket;
  defunctDirectPiChildren: number;
  otherDirectChildren: MemoryProcessBucket;
  processes: MemoryProcessDetails;
  footprintStatus: string;
  footprintError: string | null;
  footprintTotalKb: number | null;
  appFootprintKb: number | null;
  webContentFootprint: MemoryFootprintBucket;
  webKitGpuFootprint: MemoryFootprintBucket;
  webKitNetworkingFootprint: MemoryFootprintBucket;
  footprintAgeMs: number | null;
  footprintDurationMs: number | null;
  primaryFootprintStatus?: string;
  primaryFootprintError?: string | null;
  primaryFootprintDurationMs?: number | null;
  diagnosticFootprintStatus?: string;
  diagnosticFootprintError?: string | null;
  diagnosticFootprintDurationMs?: number | null;
}

interface PiRuntimeComponentDiagnostic {
  status: string;
  path: string | null;
  version: string | null;
  reason: string | null;
}

interface PiRuntimeDiagnostics {
  activeSource: string;
  overrideSource: string | null;
  bundledPackage: string;
  bundledExpectedVersion: string;
  bundled: PiRuntimeComponentDiagnostic;
  system: PiRuntimeComponentDiagnostic;
  node: PiRuntimeComponentDiagnostic;
  npmRole: string;
}

export interface AboutInfo {
  appName: string;
  packageName: string;
  version: string;
  buildMode: string;
  commitSha: string | null;
  uiReloadCount: number;
  workspaceRoot: string | null;
  devInstanceId: string | null;
  devPort: string | null;
  devBridgePort: string | null;
  os: string;
  arch: string;
  pid: number;
  piRuntime: PiRuntimeDiagnostics;
  workspaceSelectionDiagnostics?: WorkspaceSelectionDiagnostics;
}

export interface RuntimeToolDiagnostic {
  id: "node" | "python" | "pi" | "gh" | "git" | "npm";
  label: string;
  source: string;
  version: string | null;
  path: string | null;
  status: string;
  reason: string | null;
}
