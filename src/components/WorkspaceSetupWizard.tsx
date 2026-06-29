import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useState } from "react";
import type {
  PiReadinessReport,
  PrerequisiteCheckReport,
  PrerequisiteCheckResult,
  WorkspaceClonePlan,
  WorkspaceSetupState,
  WorkspaceValidationResult,
} from "../types";
import {
  cloneWorkspace,
  getWorkspaceSetupState,
  pickDirectory,
  pickWorkspaceRoot,
  prepareWorkspaceClone,
  runPrerequisiteChecks,
  selectWorkspaceRoot,
  validateWorkspaceRoot,
} from "../services/workspace";
import { formatError } from "../lib/format";
import { evaluateStartupReadiness } from "../lib/startupReadiness";
import { runPiReadinessCheck } from "../services/piReadiness";
import { PiReadinessPanel } from "./PiReadinessPanel";

type SetupStep = "select" | "clone";

const PREREQUISITE_SETUP_DOCS_URL =
  "https://github.com/spletnik/repohub-gui#new-machine-install-with-km-repo-tasks";

type WorkspaceSetupWizardProps = {
  onWorkspaceReady: () => void;
  onStartupReady?: () => void;
  onContinueAnyway?: () => void;
  continuedAnyway?: boolean;
};

function formatCommand(command: string[]) {
  return command.map((part) => (part.includes(" ") ? JSON.stringify(part) : part)).join(" ");
}

function lastPathSegment(path: string | null | undefined) {
  const parts = (path ?? "").split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || "km-repo-tasks";
}

function joinPath(parent: string, child: string) {
  return `${parent.replace(/[\\/]+$/, "")}/${child}`;
}

function MarkerList({ validation }: { validation: WorkspaceValidationResult | null }) {
  if (!validation) return null;
  return (
    <ul className="workspace-setup-markers" aria-label="Workspace validation markers">
      {validation.markers.map((marker) => (
        <li key={marker.path} className={marker.exists ? "ok" : "missing"}>
          <span aria-hidden="true">{marker.exists ? "✓" : "!"}</span>
          <span>{marker.label}</span>
          <code>{marker.kind}</code>
        </li>
      ))}
    </ul>
  );
}

function statusLabel(status: PrerequisiteCheckResult["status"]) {
  switch (status) {
    case "passed":
      return "Passed";
    case "failed":
      return "Needs action";
    case "warning":
      return "Warning";
    case "pending":
      return "Pending";
  }
}

function copyText(text: string | null) {
  if (!text || !navigator.clipboard) return;
  void navigator.clipboard.writeText(text);
}

function CheckCard({ check }: { check: PrerequisiteCheckResult }) {
  const hasDetails = Boolean(check.command || check.outputSummary);
  const isFailed = check.status === "failed";

  return (
    <article className={`workspace-check-card ${check.status}`}>
      <header>
        <div>
          <h3>{check.title}</h3>
          <p>{check.explanation}</p>
        </div>
        <span className={`workspace-check-status ${check.status}`}>
          {statusLabel(check.status)}
        </span>
      </header>
      {hasDetails ? (
        <details className="workspace-check-details">
          <summary>{isFailed ? "Raw command output" : "Check details"}</summary>
          {check.command ? (
            <div className="workspace-check-command">
              <span>Check</span>
              <code>{check.command}</code>
            </div>
          ) : null}
          {check.outputSummary ? <pre>{check.outputSummary}</pre> : null}
        </details>
      ) : null}
      <div className="workspace-check-actions">
        {check.remediationCommand ? (
          <button
            type="button"
            className="secondary-button"
            onClick={() => copyText(check.remediationCommand)}
          >
            Copy fix
          </button>
        ) : null}
        {check.docsUrl ? (
          <button
            type="button"
            className="secondary-button"
            onClick={() => void openUrl(check.docsUrl!)}
          >
            Open docs
          </button>
        ) : null}
      </div>
    </article>
  );
}

function PrerequisitePanel({
  report,
  busy,
  onRetry,
}: {
  report: PrerequisiteCheckReport | null;
  busy: boolean;
  onRetry: () => void;
}) {
  const required = report?.checks.filter((check) => check.severity === "required") ?? [];
  const warnings = report?.checks.filter((check) => check.severity === "warning") ?? [];
  const requiredFailures = required.filter((check) => check.status === "failed").length;

  return (
    <section className="workspace-prerequisites" aria-label="Prerequisite checks">
      <div className="workspace-prerequisites-header">
        <div>
          <div className="workspace-setup-eyebrow">Prerequisite checks</div>
          <h2>Make setup failures actionable</h2>
          <p>
            Checks are read-only, bounded, and retryable. Missing software should be handled by the
            installer-level RepoHub Prerequisites.pkg path first, then rechecked here.
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={onRetry} disabled={busy}>
          {busy ? "Checking…" : "Retry checks"}
        </button>
      </div>
      {requiredFailures > 0 ? (
        <div className="workspace-setup-message warning">
          {requiredFailures} required check{requiredFailures === 1 ? "" : "s"} need action before
          RepoHub can run reliably.
        </div>
      ) : null}
      <div className="workspace-setup-message">
        Run <strong>RepoHub Prerequisites.pkg</strong> from the RepoHub DMG to install or launch
        setup for Git, GitHub CLI, Node/npm, Python 3, and Pi. Authentication remains interactive
        and operator-owned; retry these checks after the installer finishes.
        <button
          type="button"
          className="secondary-button inline-action"
          onClick={() => void openUrl(PREREQUISITE_SETUP_DOCS_URL)}
        >
          Open setup PKG docs
        </button>
      </div>
      <div className="workspace-check-groups">
        <div>
          <h3>Required</h3>
          <div className="workspace-check-grid">
            {required.map((check) => (
              <CheckCard key={check.id} check={check} />
            ))}
          </div>
        </div>
        <div>
          <h3>Warnings</h3>
          <div className="workspace-check-grid">
            {warnings.map((check) => (
              <CheckCard key={check.id} check={check} />
            ))}
          </div>
        </div>
      </div>
      {report?.setupLog.length ? (
        <details className="workspace-setup-log" open>
          <summary>Setup log</summary>
          <ul>
            {report.setupLog.map((entry) => (
              <li key={entry}>{entry}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

export function WorkspaceSetupWizard({
  onWorkspaceReady,
  onStartupReady,
  onContinueAnyway,
  continuedAnyway = false,
}: WorkspaceSetupWizardProps) {
  const [setupState, setSetupState] = useState<WorkspaceSetupState | null>(null);
  const [step, setStep] = useState<SetupStep>("select");
  const [selectedPath, setSelectedPath] = useState("");
  const [cloneTarget, setCloneTarget] = useState("");
  const [validation, setValidation] = useState<WorkspaceValidationResult | null>(null);
  const [clonePlan, setClonePlan] = useState<WorkspaceClonePlan | null>(null);
  const [prerequisiteReport, setPrerequisiteReport] = useState<PrerequisiteCheckReport | null>(
    null,
  );
  const [piReport, setPiReport] = useState<PiReadinessReport | null>(null);
  const [piBusy, setPiBusy] = useState(true);
  const [piError, setPiError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checksBusy, setChecksBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refreshPrerequisites = async (workspacePath?: string | null) => {
    setChecksBusy(true);
    try {
      const report = await runPrerequisiteChecks(workspacePath || undefined);
      setPrerequisiteReport(report);
    } catch (error) {
      setMessage(formatError(error, "run prerequisite checks"));
    } finally {
      setChecksBusy(false);
    }
  };

  const refreshPiReadiness = async () => {
    setPiBusy(true);
    setPiError(null);
    try {
      setPiReport(await runPiReadinessCheck());
    } catch (error) {
      setPiError(formatError(error, "check Pi readiness"));
    } finally {
      setPiBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void getWorkspaceSetupState()
      .then((state) => {
        if (cancelled) return;
        setSetupState(state);
        setCloneTarget(state.recommendedPath);
        setClonePlan({
          remote: state.cloneRemote,
          targetPath: state.recommendedPath,
          parentPath: "",
          command: state.cloneCommand,
          canClone: false,
          targetExists: false,
          errors: [],
        });
        void refreshPrerequisites(state.workspaceRoot);
        void refreshPiReadiness();
      })
      .catch((error) => {
        if (!cancelled) setMessage(formatError(error, "load workspace setup"));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const displayedCommand = useMemo(() => {
    if (clonePlan) return formatCommand(clonePlan.command);
    if (setupState) return formatCommand(setupState.cloneCommand);
    return "git clone git@github.com:spletnik/km-repo-tasks.git ~/IdeaProjects/km-repo-tasks";
  }, [clonePlan, setupState]);

  const activeWorkspaceForChecks = validation?.valid ? selectedPath : setupState?.workspaceRoot;
  const startupReadiness = evaluateStartupReadiness({
    setupState,
    prerequisiteReport,
    piReport,
    prerequisiteBusy: checksBusy,
    piBusy,
  });

  useEffect(() => {
    if (startupReadiness.ready && setupState?.hasWorkspace) {
      onStartupReady?.();
    }
  }, [onStartupReady, setupState?.hasWorkspace, startupReadiness.ready]);

  const validateSelectedPath = async (path: string) => {
    const result = await validateWorkspaceRoot(path);
    setValidation(result);
    setMessage(
      result.valid
        ? "Workspace markers look good. You can connect this folder."
        : "This folder is not a valid km-repo-tasks workspace yet.",
    );
    if (result.valid) {
      await refreshPrerequisites(path);
    }
  };

  const handlePickSelected = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const path = await pickWorkspaceRoot();
      if (!path) {
        setMessage("Choose a folder to validate an existing RepoHub workspace.");
        return;
      }
      setSelectedPath(path);
      setValidation(null);
      await validateSelectedPath(path);
    } catch (error) {
      setMessage(formatError(error, "choose workspace folder"));
    } finally {
      setBusy(false);
    }
  };

  const handleValidateSelected = async () => {
    if (!selectedPath) return;
    setBusy(true);
    setMessage(null);
    try {
      await validateSelectedPath(selectedPath);
    } catch (error) {
      setMessage(formatError(error, "validate workspace"));
    } finally {
      setBusy(false);
    }
  };

  const handleConnectSelected = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await selectWorkspaceRoot(selectedPath);
      onWorkspaceReady();
    } catch (error) {
      setMessage(formatError(error, "connect workspace"));
    } finally {
      setBusy(false);
    }
  };

  const prepareCloneTarget = async (targetPath: string) => {
    const plan = await prepareWorkspaceClone(targetPath, setupState?.cloneRemote);
    setClonePlan(plan);
    setMessage(
      plan.canClone
        ? "Review the command below, then confirm only if this target path is correct."
        : "Clone target needs attention before git clone can run.",
    );
  };

  const handlePickCloneDestination = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const parentPath = await pickDirectory("Choose destination folder for km-repo-tasks clone");
      if (!parentPath) {
        setMessage("Choose a destination folder before reviewing the clone command.");
        return;
      }
      const targetPath = joinPath(parentPath, lastPathSegment(setupState?.recommendedPath));
      setCloneTarget(targetPath);
      setClonePlan(null);
      await prepareCloneTarget(targetPath);
    } catch (error) {
      setMessage(formatError(error, "choose clone destination"));
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareClone = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await prepareCloneTarget(cloneTarget);
    } catch (error) {
      setMessage(formatError(error, "prepare clone"));
    } finally {
      setBusy(false);
    }
  };

  const handleClone = async () => {
    if (!clonePlan) return;
    setBusy(true);
    setMessage(null);
    try {
      await cloneWorkspace(clonePlan.targetPath, true, clonePlan.remote);
      onWorkspaceReady();
    } catch (error) {
      setMessage(formatError(error, "clone workspace"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className={`workspace-setup-wizard${continuedAnyway ? " startup-readiness-continued" : ""}`}
      aria-label="Startup readiness setup wizard"
    >
      <div className="workspace-setup-shell">
        <header className="workspace-setup-hero">
          <div>
            <div className="workspace-setup-eyebrow">First-run setup</div>
            <h1>Set up RepoHub in a few safe steps</h1>
            <p>
              Connect the <code>km-repo-tasks</code> workspace, review local prerequisites, and
              confirm Pi is ready before starting an AI-backed RepoHub session.
            </p>
          </div>
          <ol className="workspace-setup-steps" aria-label="Setup steps">
            <li className="active">1 Workspace</li>
            <li>2 Prerequisites</li>
            <li>3 Pi readiness</li>
          </ol>
        </header>

        <section className="startup-readiness-banner" aria-label="Startup readiness gate">
          <div>
            <div className="workspace-setup-eyebrow">Startup readiness gate</div>
            <h2>
              {startupReadiness.ready
                ? "Ready to open RepoHub"
                : "Readiness checks must pass before startup"}
            </h2>
            <p>
              RepoHub checks workspace, Git/GitHub, Pi RPC/model readiness, app identity, and
              harness validation on every launch. Missing software routes to the installer-level
              RepoHub Prerequisites.pkg path; auth/model setup stays interactive. Warning-only
              Python, Node.js, and npm checks stay visible but do not block startup.
            </p>
          </div>
          {startupReadiness.ready ? (
            <div className="workspace-setup-message success">All strict startup checks passed.</div>
          ) : (
            <div className="startup-readiness-actions">
              {startupReadiness.checking ? (
                <span className="workspace-setup-message">Checking readiness…</span>
              ) : null}
              {setupState?.hasWorkspace && onContinueAnyway ? (
                <button type="button" className="primary-button danger" onClick={onContinueAnyway}>
                  Continue anyway for this launch
                </button>
              ) : null}
            </div>
          )}
          {startupReadiness.blockers.length ? (
            <div className="startup-readiness-blockers" aria-label="Startup blockers">
              {startupReadiness.blockers.map((blocker) => (
                <article key={`${blocker.source}:${blocker.id}`}>
                  <strong>Startup blocker: {blocker.title}</strong>
                  <span>{blocker.status}</span>
                  <p>
                    Open the matching readiness card below for details, retry, and next actions.
                  </p>
                </article>
              ))}
            </div>
          ) : null}
          {continuedAnyway && startupReadiness.blockers.length ? (
            <div className="workspace-setup-message warning">
              Continue-anyway is active for this launch only. Failed checks remain visible and
              retryable here; they are not marked healthy.
            </div>
          ) : null}
        </section>

        <div className="workspace-setup-content">
          <div className="workspace-setup-primary">
            <div className="workspace-setup-card">
              <div className="workspace-setup-card-heading">
                <div className="workspace-setup-step-badge">1</div>
                <div>
                  <div className="workspace-setup-eyebrow">Workspace</div>
                  <h2>Connect your RepoHub workspace</h2>
                  <p>
                    RepoHub stores task state, commands, scripts, and harness rules in the versioned{" "}
                    <code>km-repo-tasks</code> checkout.
                  </p>
                </div>
              </div>
              <div
                className="workspace-setup-tabs"
                role="tablist"
                aria-label="Workspace setup options"
              >
                <button
                  type="button"
                  className={step === "select" ? "active" : ""}
                  onClick={() => setStep("select")}
                >
                  Select existing
                </button>
                <button
                  type="button"
                  className={step === "clone" ? "active" : ""}
                  onClick={() => setStep("clone")}
                >
                  Clone workspace
                </button>
              </div>

              {step === "select" ? (
                <div className="workspace-setup-panel">
                  <div className="workspace-picker-card">
                    <div>
                      <h3>Pick the existing workspace folder</h3>
                      <p>
                        Use the native folder picker and select the <code>km-repo-tasks</code>
                        checkout. RepoHub validates the folder markers before enabling connect.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={handlePickSelected}
                      disabled={busy}
                    >
                      {busy ? "Opening…" : "Choose folder…"}
                    </button>
                  </div>
                  <div className="workspace-selected-folder" aria-label="Selected workspace folder">
                    <span>Selected folder</span>
                    <code>{selectedPath || "No folder selected yet"}</code>
                  </div>
                  <div className="workspace-setup-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={handleValidateSelected}
                      disabled={busy || selectedPath.trim().length === 0}
                    >
                      Recheck selected folder
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={handleConnectSelected}
                      disabled={busy || !validation?.valid}
                    >
                      Use this workspace
                    </button>
                  </div>
                  <MarkerList validation={validation} />
                </div>
              ) : (
                <div className="workspace-setup-panel">
                  <div className="workspace-picker-card">
                    <div>
                      <h3>Pick where RepoHub should clone</h3>
                      <p>
                        Choose the destination parent folder. RepoHub will create the{" "}
                        <code>km-repo-tasks</code> folder there and show the exact git command
                        before cloning.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={handlePickCloneDestination}
                      disabled={busy}
                    >
                      {busy ? "Opening…" : "Choose destination…"}
                    </button>
                  </div>
                  <div className="workspace-selected-folder" aria-label="Clone target folder">
                    <span>Clone target folder</span>
                    <code>{cloneTarget || "No destination selected yet"}</code>
                  </div>
                  <div className="workspace-setup-command" aria-label="Clone command preview">
                    <span>Command preview</span>
                    <code>{displayedCommand}</code>
                  </div>
                  {clonePlan?.errors.length ? (
                    <ul className="workspace-setup-errors">
                      {clonePlan.errors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="workspace-setup-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={handlePrepareClone}
                      disabled={busy || cloneTarget.trim().length === 0}
                    >
                      Recheck clone command
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={handleClone}
                      disabled={busy || !clonePlan?.canClone}
                    >
                      Confirm and run git clone
                    </button>
                  </div>
                  <p className="workspace-setup-note">
                    Clone is the only mutating setup action here, and it runs only after this
                    confirmation page shows the remote, target path, and exact command.
                  </p>
                </div>
              )}

              {message ? <div className="workspace-setup-message">{message}</div> : null}
            </div>
          </div>

          <div className="workspace-setup-secondary">
            <PiReadinessPanel
              report={piReport}
              busy={piBusy}
              error={piError}
              onRetry={() => void refreshPiReadiness()}
            />
            <PrerequisitePanel
              report={prerequisiteReport}
              busy={checksBusy}
              onRetry={() => void refreshPrerequisites(activeWorkspaceForChecks)}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
