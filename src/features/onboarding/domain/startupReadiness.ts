import type {
  PiReadinessReport,
  PrerequisiteCheckReport,
  PrerequisiteCheckResult,
  WorkspaceSetupState,
} from "../../../shared/onboarding";

type StartupReadinessBlocker = {
  id: string;
  title: string;
  explanation: string;
  source: "workspace" | "prerequisite" | "pi";
  status: string;
};

export type StartupReadinessWarning = {
  id: string;
  title: string;
  explanation: string;
  source: "prerequisite" | "pi";
  status: string;
  command: string | null;
  outputSummary: string | null;
  remediationCommand: string | null;
  docsUrl: string | null;
};

export type StartupReadinessPolicy = {
  ready: boolean;
  checking: boolean;
  blockers: StartupReadinessBlocker[];
  warnings: StartupReadinessWarning[];
};

type StartupReadinessInput = {
  setupState: WorkspaceSetupState | null;
  prerequisiteReport: PrerequisiteCheckReport | null;
  piReport: PiReadinessReport | null;
  prerequisiteBusy: boolean;
  piBusy: boolean;
};

const STRICT_PREREQUISITE_IDS = new Set(["git", "github-access", "python3", "harness-validation"]);

const WARNING_ONLY_IDS = new Set([
  "node",
  "npm",
  "github-keychain",
  "github-ssh",
  "gh-auth",
  "pi-cli",
]);

function checkIsPassing(check: PrerequisiteCheckResult) {
  return check.status === "passed";
}

function checkBlocksStartup(check: PrerequisiteCheckResult) {
  if (WARNING_ONLY_IDS.has(check.id)) return false;
  if (STRICT_PREREQUISITE_IDS.has(check.id)) return !checkIsPassing(check);
  return check.severity === "required" && !checkIsPassing(check);
}

function checkWarning(check: PrerequisiteCheckResult): StartupReadinessWarning | null {
  if (check.status === "passed") return null;
  if (!WARNING_ONLY_IDS.has(check.id) && checkBlocksStartup(check)) return null;
  return {
    id: check.id,
    title: check.title,
    explanation: check.explanation,
    source: "prerequisite",
    status: check.status,
    command: check.command,
    outputSummary: check.outputSummary,
    remediationCommand: check.remediationCommand,
    docsUrl: check.docsUrl,
  };
}

function prerequisiteBlocker(check: PrerequisiteCheckResult): StartupReadinessBlocker {
  return {
    id: check.id,
    title: check.title,
    explanation: check.explanation,
    source: "prerequisite",
    status: check.status,
  };
}

function piBlockers(report: PiReadinessReport | null): StartupReadinessBlocker[] {
  if (!report) {
    return [
      {
        id: "pi-readiness-pending",
        title: "Pi readiness",
        explanation:
          "Pivan is still checking Pi runtime, RPC, model catalog, and provider authentication readiness.",
        source: "pi",
        status: "pending",
      },
    ];
  }

  if (["ready", "degraded", "rpc-failed", "unknown"].includes(report.status)) return [];

  const failedChecks = report.checks.filter(
    (check) => check.severity === "required" && !checkIsPassing(check),
  );
  if (failedChecks.length) {
    return failedChecks.map((check) => ({
      ...prerequisiteBlocker(check),
      source: "pi" as const,
    }));
  }

  return [
    {
      id: `pi-${report.status}`,
      title: "Pi readiness",
      explanation: report.summary,
      source: "pi",
      status: report.status,
    },
  ];
}

function piWarning(report: PiReadinessReport | null): StartupReadinessWarning | null {
  if (!report || !["degraded", "rpc-failed", "unknown"].includes(report.status)) return null;
  const failedChecks = report.checks
    .filter((check) => !checkIsPassing(check))
    .map((check) => `${check.title}: ${check.status}`);
  return {
    id: `pi-${report.status}`,
    title: "Pi readiness",
    explanation: report.summary,
    source: "pi",
    status: report.status,
    command: report.smokeCommand,
    outputSummary:
      failedChecks.join("; ") ||
      (report.selectedModel
        ? `Configured default model was not returned: ${report.selectedModel}`
        : null),
    remediationCommand: "pi",
    docsUrl: null,
  };
}

export function evaluateStartupReadiness({
  setupState,
  prerequisiteReport,
  piReport,
  prerequisiteBusy,
  piBusy,
}: StartupReadinessInput): StartupReadinessPolicy {
  const blockers: StartupReadinessBlocker[] = [];
  const warnings: StartupReadinessWarning[] = [];

  if (!setupState) {
    blockers.push({
      id: "workspace-pending",
      title: "Workspace",
      explanation: "Pivan is still resolving the selected Pivan workspace.",
      source: "workspace",
      status: "pending",
    });
  } else if (
    !setupState.hasWorkspace ||
    !setupState.validation?.valid ||
    !setupState.workspaceRoot
  ) {
    blockers.push({
      id: "workspace-invalid",
      title: "Workspace",
      explanation: "Select or clone a valid Pivan workspace before opening the main app.",
      source: "workspace",
      status: "failed",
    });
  }

  if (!prerequisiteReport) {
    blockers.push({
      id: "prerequisites-pending",
      title: "Prerequisite checks",
      explanation: "Pivan is still checking Git, GitHub, and harness readiness.",
      source: "prerequisite",
      status: "pending",
    });
  } else {
    for (const check of prerequisiteReport.checks) {
      if (checkBlocksStartup(check)) {
        blockers.push(prerequisiteBlocker(check));
      }
      const warning = checkWarning(check);
      if (warning) warnings.push(warning);
    }
  }

  blockers.push(...piBlockers(piReport));
  const degradedPiWarning = piWarning(piReport);
  if (degradedPiWarning) warnings.push(degradedPiWarning);

  return {
    ready: blockers.length === 0 && !prerequisiteBusy && !piBusy,
    checking: prerequisiteBusy || piBusy,
    blockers,
    warnings,
  };
}
