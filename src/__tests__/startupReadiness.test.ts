import { describe, expect, it } from "vitest";
import type { PiReadinessReport, PrerequisiteCheckReport, PrerequisiteCheckResult } from "../types";
import { evaluateStartupReadiness } from "../lib/startupReadiness";

const pass = (id: string, title = id): PrerequisiteCheckResult => ({
  id,
  title,
  severity: "required",
  status: "passed",
  explanation: `${title} passed`,
  command: null,
  outputSummary: null,
  remediationCommand: null,
  docsUrl: null,
  retryable: true,
});

const setupState = {
  hasWorkspace: true,
  workspaceRoot: "/workspace",
  validation: { path: "/workspace", valid: true, markers: [], errors: [] },
  recommendedPath: "/workspace",
  cloneRemote: "git@github.com:spletnik/km-repo-tasks.git",
  cloneCommand: ["git", "clone"],
};

const readyPi: PiReadinessReport = {
  status: "ready",
  summary: "Pi is ready.",
  piPath: "/usr/local/bin/pi",
  version: "1.0.0",
  selectedModel: "model",
  modelCount: 1,
  agentDir: "/Users/dev/.pi/agent",
  smokeCommand: "pi --no-session -p READY",
  checks: [pass("pi-cli", "Pi CLI")],
  setupLog: [],
};

const readyPrerequisites: PrerequisiteCheckReport = {
  checks: [
    pass("git", "Git"),
    pass("github-ssh", "GitHub SSH"),
    pass("gh-auth", "GitHub CLI"),
    pass("pi-cli", "Pi CLI"),
    pass("harness-validation", "Harness validation"),
    { ...pass("python3", "Python 3"), severity: "warning" },
    { ...pass("node", "Node.js"), severity: "warning" },
    { ...pass("npm", "npm"), severity: "warning" },
  ],
  setupLog: [],
};

describe("evaluateStartupReadiness", () => {
  it("allows startup when strict workspace, prerequisite, and Pi checks pass", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: readyPrerequisites,
      piReport: readyPi,
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
  });

  it("blocks on GitHub CLI auth warnings under strict startup policy", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: {
        checks: readyPrerequisites.checks.map((check) => {
          if (check.id === "gh-auth") {
            return { ...check, status: "warning" as const, explanation: "gh auth missing" };
          }
          return check;
        }),
        setupLog: [],
      },
      piReport: readyPi,
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(false);
    expect(policy.blockers.map((blocker) => blocker.id)).toEqual(["gh-auth"]);
  });

  it("allows startup without an App identity prerequisite when other strict checks pass", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: readyPrerequisites,
      piReport: readyPi,
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
    expect(policy.warnings).toHaveLength(0);
  });

  it("keeps Python, Node.js, and npm warning-only checks visible without blocking startup", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: {
        checks: readyPrerequisites.checks.map((check) =>
          ["python3", "node", "npm"].includes(check.id)
            ? { ...check, status: "warning" as const, explanation: `${check.title} missing` }
            : check,
        ),
        setupLog: [],
      },
      piReport: readyPi,
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
    expect(policy.warnings.map((warning) => warning.id)).toEqual(["python3", "node", "npm"]);
  });

  it("keeps workspace template drift warning-only and non-blocking", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: {
        checks: [
          ...readyPrerequisites.checks,
          {
            ...pass("workspace-template", "Workspace template drift"),
            severity: "warning" as const,
            status: "warning" as const,
            explanation: "AGENTS.md differs from the app scaffold.",
          },
        ],
        setupLog: [],
      },
      piReport: readyPi,
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
    expect(policy.warnings).toContainEqual(
      expect.objectContaining({ id: "workspace-template", status: "warning" }),
    );
  });

  it("blocks degraded Pi readiness even when individual checks are not failed", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: readyPrerequisites,
      piReport: { ...readyPi, status: "degraded", summary: "Default model mismatch." },
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(false);
    expect(policy.blockers).toEqual([
      expect.objectContaining({ id: "pi-degraded", source: "pi", status: "degraded" }),
    ]);
  });
});
