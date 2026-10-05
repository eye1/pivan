import type { WorkspaceSelectionDiagnostics } from "../types/workspaceSelectionDiagnostics";

type WorkspaceMarkerStatus = {
  label: string;
  path: string;
  kind: "file" | "directory" | string;
  exists: boolean;
};

export type WorkspaceValidationResult = {
  path: string;
  valid: boolean;
  markers: WorkspaceMarkerStatus[];
  errors: string[];
};

export type WorkspaceSetupState = {
  selectionDiagnostics?: WorkspaceSelectionDiagnostics;
  hasWorkspace: boolean;
  workspaceRoot: string | null;
  validation: WorkspaceValidationResult | null;
  recommendedPath: string;
  cloneRemote: string;
  cloneCommand: string[];
};

export type WorkspaceClonePlan = {
  remote: string;
  targetPath: string;
  parentPath: string;
  command: string[];
  canClone: boolean;
  targetExists: boolean;
  errors: string[];
};

export type WorkspaceScaffoldPlan = {
  targetPath: string;
  parentPath: string;
  canCreate: boolean;
  targetExists: boolean;
  targetEmpty: boolean;
  fileCount: number;
  directoryCount: number;
  entries: Array<{
    path: string;
    kind: "file" | "directory" | string;
  }>;
  errors: string[];
};

export type WorkspaceTemplateDriftReport = {
  workspaceRoot: string;
  checkedRequiredFileCount: number;
  missingRequiredFiles: string[];
  changedRequiredFiles: string[];
};

export type PrerequisiteCheckResult = {
  id: string;
  title: string;
  severity: "required" | "warning";
  status: "passed" | "failed" | "warning" | "pending";
  explanation: string;
  command: string | null;
  outputSummary: string | null;
  remediationCommand: string | null;
  docsUrl: string | null;
  retryable: boolean;
};

export type PrerequisiteCheckReport = {
  checks: PrerequisiteCheckResult[];
  setupLog: string[];
};

export type PiReadinessReport = {
  status: "missing" | "rpc-failed" | "no-model" | "ready" | "degraded" | "unknown";
  summary: string;
  piPath: string | null;
  version: string | null;
  selectedModel: string | null;
  modelCount: number;
  agentDir: string;
  smokeCommand: string | null;
  activePiSource?: "bundled" | "system" | string;
  bundledPiPath?: string | null;
  bundledPiVersion?: string | null;
  systemPiPath?: string | null;
  systemPiVersion?: string | null;
  nodePath?: string | null;
  nodeVersion?: string | null;
  npmRuntimeRole?: string;
  checks: PrerequisiteCheckResult[];
  setupLog: string[];
};
