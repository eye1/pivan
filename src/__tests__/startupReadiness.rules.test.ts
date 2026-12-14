import { describe, expect, it } from "vitest";
import type {
  PiReadinessReport,
  PrerequisiteCheckReport,
  PrerequisiteCheckResult,
} from "../shared/onboarding";
import { evaluateStartupReadiness } from "../features/onboarding/domain/startupReadiness";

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

const fail = (id: string, title = id): PrerequisiteCheckResult => ({
  id,
  title,
  severity: "required",
  status: "failed",
  explanation: `${title} failed`,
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
  cloneRemote: "git@github.com:OWNER/pivan-workspace.git",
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
    pass("github-access", "GitHub access"),
    { ...pass("github-ssh", "GitHub SSH"), severity: "warning" },
    { ...pass("gh-auth", "GitHub CLI"), severity: "warning" },
    pass("pi-cli", "Pi CLI"),
    pass("harness-validation", "Harness validation"),
    pass("python3", "Python 3"),
    { ...pass("node", "Bundled Node.js"), severity: "required" },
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

  it("allows startup when SSH is ready and GitHub CLI auth is only a warning", () => {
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

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
    expect(policy.warnings.map((warning) => warning.id)).toEqual(["gh-auth"]);
  });

  it("blocks startup when neither SSH nor HTTPS/GitHub CLI access is ready", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: {
        checks: readyPrerequisites.checks.map((check) => {
          if (check.id === "github-access") {
            return {
              ...check,
              status: "failed" as const,
              explanation: "No GitHub transport ready",
            };
          }
          if (["github-ssh", "gh-auth"].includes(check.id)) {
            return { ...check, status: "failed" as const, explanation: `${check.title} missing` };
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
    expect(policy.blockers.map((blocker) => blocker.id)).toEqual(["github-access"]);
    expect(policy.warnings.map((warning) => warning.id)).toEqual(["github-ssh", "gh-auth"]);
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

  it("blocks startup when Python is too old", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: {
        checks: readyPrerequisites.checks.map((check) =>
          check.id === "python3"
            ? { ...check, status: "failed" as const, explanation: "Python 3.8.2 is too old" }
            : check,
        ),
        setupLog: [],
      },
      piReport: readyPi,
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(false);
    expect(policy.blockers).toEqual([
      expect.objectContaining({ id: "python3", source: "prerequisite", status: "failed" }),
    ]);
    expect(policy.warnings).toHaveLength(0);
  });

  it("treats a missing or unusable bundled Node.js as a required startup blocker, not a warning", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: {
        checks: readyPrerequisites.checks.map((check) =>
          check.id === "node"
            ? { ...check, status: "failed" as const, explanation: "Bundled Node.js missing" }
            : check,
        ),
        setupLog: [],
      },
      piReport: readyPi,
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(false);
    expect(policy.blockers).toEqual([
      expect.objectContaining({ id: "node", source: "prerequisite", status: "failed" }),
    ]);
    expect(policy.warnings).toHaveLength(0);
  });

  it("keeps workspace template drift warning-only and non-blocking with bounded details", () => {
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
            outputSummary:
              "checked 8 template-owned harness file(s); changed: AGENTS.md; 2 workspace-side extra file(s) ignored as informational; sample: local.md",
            remediationCommand: "Update scaffold-owned files from current Pivan release notes.",
            docsUrl: "https://github.com/eye1/pivan/blob/main/SETUP.md#install",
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
      expect.objectContaining({
        id: "workspace-template",
        source: "prerequisite",
        status: "warning",
        outputSummary: expect.stringContaining("ignored as informational"),
        remediationCommand: expect.stringContaining("Update scaffold-owned files"),
      }),
    );
  });

  it("does not elevate workspace-side extras when template-owned files pass", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: {
        checks: [
          ...readyPrerequisites.checks,
          {
            ...pass("workspace-template", "Workspace template drift"),
            severity: "warning" as const,
            outputSummary:
              "checked 8 template-owned harness file(s); 2 workspace-side extra file(s) ignored as informational; sample: local.md",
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
    expect(policy.warnings.map((warning) => warning.id)).not.toContain("workspace-template");
  });

  it("allows startup with a visible warning for degraded default-model Pi readiness", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: readyPrerequisites,
      piReport: { ...readyPi, status: "degraded", summary: "Default model mismatch." },
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
    expect(policy.warnings).toEqual([
      expect.objectContaining({ id: "pi-degraded", source: "pi", status: "degraded" }),
    ]);
  });

  it("allows startup with a visible warning when provider authentication is not ready", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: readyPrerequisites,
      piReport: {
        ...readyPi,
        status: "degraded",
        summary:
          "Pi runtime and model catalog are available, but provider authentication is not confirmed.",
        checks: [
          pass("pi-runtime", "Pi runtime"),
          pass("pi-rpc", "Pi RPC"),
          pass("pi-models", "Model catalog"),
          {
            ...pass("pi-auth", "Provider authentication"),
            severity: "warning" as const,
            status: "warning" as const,
            explanation: "credentials_not_configured",
          },
        ],
      },
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
    expect(policy.warnings).toEqual([
      expect.objectContaining({
        id: "pi-degraded",
        source: "pi",
        outputSummary: expect.stringContaining("Provider authentication: warning"),
      }),
    ]);
  });

  it("keeps a duplicate prerequisite Pi CLI failure warning-only when Pi readiness is usable", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: {
        checks: readyPrerequisites.checks.map((check) =>
          check.id === "pi-cli" ? fail("pi-cli", "Pi CLI") : check,
        ),
        setupLog: [],
      },
      piReport: readyPi,
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
    expect(policy.warnings.map((warning) => warning.id)).toContain("pi-cli");
  });

  it("keeps a failed standalone Pi RPC readiness probe warning-only", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: readyPrerequisites,
      piReport: {
        ...readyPi,
        status: "rpc-failed",
        summary: "Pi is installed, but RPC startup/readiness failed.",
        checks: [pass("pi-cli", "Pi CLI"), fail("pi-rpc", "Pi RPC")],
      },
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(true);
    expect(policy.blockers).toHaveLength(0);
    expect(policy.warnings).toEqual([
      expect.objectContaining({ id: "pi-rpc-failed", source: "pi", status: "rpc-failed" }),
    ]);
  });

  it("still blocks startup when Pi RPC works but no usable models are available", () => {
    const policy = evaluateStartupReadiness({
      setupState,
      prerequisiteReport: readyPrerequisites,
      piReport: {
        ...readyPi,
        status: "no-model",
        summary: "Pi RPC works, but no model catalog entries are visible yet.",
        modelCount: 0,
        checks: [pass("pi-cli", "Pi CLI"), fail("pi-models", "Model catalog")],
      },
      prerequisiteBusy: false,
      piBusy: false,
    });

    expect(policy.ready).toBe(false);
    expect(policy.blockers).toEqual([
      expect.objectContaining({ id: "pi-models", source: "pi", status: "failed" }),
    ]);
    expect(policy.warnings.map((warning) => warning.id)).not.toContain("pi-degraded");
  });
});
