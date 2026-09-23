import type { PrerequisiteCheckReport } from "../../../shared/onboarding";

const WORKSPACE_ACTION_PREREQUISITES = new Set(["git", "github-access", "python3"]);

export type WorkspaceActionGate = {
  blocked: boolean;
  checking: boolean;
  reasons: string[];
  summary: string | null;
};

export function evaluateWorkspaceActionGate(
  report: PrerequisiteCheckReport | null,
  checking: boolean,
): WorkspaceActionGate {
  if (checking || !report) {
    return {
      blocked: true,
      checking: true,
      reasons: ["Prerequisite checks are still running."],
      summary: "Workspace actions unlock after Git, GitHub access, and Python checks finish.",
    };
  }
  const blockers = report.checks.filter(
    (check) => WORKSPACE_ACTION_PREREQUISITES.has(check.id) && check.status !== "passed",
  );
  const reasons = blockers.map((check) => `${check.title}: ${check.status}`);
  return {
    blocked: blockers.length > 0,
    checking: false,
    reasons,
    summary: blockers.length ? `Resolve required setup first: ${reasons.join("; ")}.` : null,
  };
}
