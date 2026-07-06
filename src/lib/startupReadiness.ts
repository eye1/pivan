import type {
  PiReadinessReport,
  PrerequisiteCheckReport,
  PrerequisiteCheckResult,
  WorkspaceSetupState,
} from "../types";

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
  source: "prerequisite";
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

const STRICT_PREREQUISITE_IDS = new Set(["git", "github-access", "pi-cli", "harness-validation"]);

const WARNING_ONLY_IDS = new Set([
  "python3",
  "node",
  "npm",
  "github-keychain",
  "github-ssh",
  "gh-auth",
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
        explanation: "RepoHub is still checking Pi CLI, RPC, model, and auth readiness.",
        source: "pi",
        status: "pending",
      },
    ];
  }

  if (report.status === "ready") return [];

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
      explanation: "RepoHub is still resolving the selected km-repo-tasks workspace.",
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
      explanation: "Select or clone a valid km-repo-tasks workspace before opening the main app.",
      source: "workspace",
      status: "failed",
    });
  }

  if (!prerequisiteReport) {
    blockers.push({
      id: "prerequisites-pending",
      title: "Prerequisite checks",
      explanation: "RepoHub is still checking Git, GitHub, and harness readiness.",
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

  return {
    ready: blockers.length === 0 && !prerequisiteBusy && !piBusy,
    checking: prerequisiteBusy || piBusy,
    blockers,
    warnings,
  };
}
