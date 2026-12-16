import type {
  PiReadinessReport,
  PrerequisiteCheckResult,
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
  WorkspaceValidationResult,
} from "../../shared/onboarding";

const parent = "/fixture";
const target = `${parent}/workspace`;
const remote = "https://code.example/team/workspace.git";

export function makeSetupState(overrides: Partial<WorkspaceSetupState> = {}): WorkspaceSetupState {
  return {
    recommendedPath: target,
    cloneRemote: remote,
    cloneCommand: ["git", "clone", remote, target],
    hasWorkspace: false,
    workspaceRoot: null,
    validation: null,
    ...overrides,
  };
}

export function makeSetupValidation(
  overrides: Partial<WorkspaceValidationResult> = {},
): WorkspaceValidationResult {
  return {
    path: target,
    valid: true,
    markers: [{ label: "AGENTS.md", path: `${target}/AGENTS.md`, kind: "file", exists: true }],
    errors: [],
    ...overrides,
  };
}

export function makeCloneReviewPlan(
  overrides: Partial<WorkspaceClonePlan> = {},
): WorkspaceClonePlan {
  return {
    remote,
    targetPath: target,
    parentPath: parent,
    command: ["git", "clone", remote, target],
    canClone: true,
    targetExists: false,
    errors: [],
    ...overrides,
  };
}

export function makeScaffoldReviewPlan(
  overrides: Partial<WorkspaceScaffoldPlan> = {},
): WorkspaceScaffoldPlan {
  return {
    targetPath: target,
    parentPath: parent,
    canCreate: true,
    targetExists: false,
    targetEmpty: true,
    fileCount: 52,
    directoryCount: 20,
    entries: [{ path: "AGENTS.md", kind: "file" }],
    errors: [],
    ...overrides,
  };
}

export function makeSetupCheck(
  overrides: Partial<PrerequisiteCheckResult> = {},
): PrerequisiteCheckResult {
  return {
    id: "git",
    title: "Git",
    severity: "required",
    status: "passed",
    explanation: "Git is available.",
    command: null,
    outputSummary: null,
    remediationCommand: null,
    docsUrl: null,
    retryable: true,
    ...overrides,
  };
}

export function makePiReadiness(overrides: Partial<PiReadinessReport> = {}): PiReadinessReport {
  return {
    status: "ready",
    summary: "Pi is ready for Pivan AI sessions.",
    piPath: "/fixture/bin/pi",
    version: "0.78.0",
    selectedModel: "fixture/model",
    modelCount: 1,
    agentDir: "/fixture/pi/agent",
    smokeCommand: null,
    checks: [],
    setupLog: [],
    ...overrides,
  };
}
