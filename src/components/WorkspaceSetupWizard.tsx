import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useState } from "react";
import type {
  PiReadinessReport,
  PrerequisiteCheckReport,
  PrerequisiteCheckResult,
  WorkspaceClonePlan,
  WorkspaceScaffoldPlan,
  WorkspaceSetupState,
  WorkspaceSummary,
  WorkspaceValidationResult,
} from "../types";
import {
  cloneWorkspace,
  createWorkspaceScaffold,
  getWorkspaceSetupState,
  pickDirectory,
  pickWorkspaceRoot,
  prepareWorkspaceClone,
  prepareWorkspaceScaffold,
  runPrerequisiteChecks,
  selectWorkspaceRoot,
  validateWorkspaceRoot,
} from "../services/workspace";
import { formatError } from "../lib/format";
import { captureStartupDiagnostics } from "../lib/startupDiagnostics";
import { evaluateStartupReadiness } from "../lib/startupReadiness";
import { runPiReadinessCheck } from "../services/piReadiness";
import { PiReadinessPanel } from "./PiReadinessPanel";

type SetupStep = "select" | "clone" | "create";

const UNIFIED_INSTALLER_DOCS_URL =
  "https://github.com/OWNER/repohub-gui#new-machine-install-with-pivan-workspace";

type WorkspaceSetupWizardProps = {
  onWorkspaceReady: (summary: WorkspaceSummary) => void;
  onStartupReady?: () => void;
  onContinueAnyway?: () => void;
  continuedAnyway?: boolean;
};

function formatCommand(command: string[]) {
  return command.map((part) => (part.includes(" ") ? JSON.stringify(part) : part)).join(" ");
}

function lastPathSegment(path: string | null | undefined) {
  const parts = (path ?? "").split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || "pivan-workspace";
}

function joinPath(parent: string, child: string) {
  return `${parent.replace(/[\\/]+$/, "")}/${child}`;
}

function repositoryNameFromRemote(remote: string) {
  const value = remote.trim();
  if (!value || /\s|[?#]/.test(value)) return null;
  let path: string;
  if (value.startsWith("https://") || value.startsWith("ssh://")) {
    try {
      const url = new URL(value);
      if (!url.hostname || (url.protocol === "https:" && (url.username || url.password)))
        return null;
      path = url.pathname;
    } catch {
      return null;
    }
  } else {
    const match = value.match(/^[^@:\s]+@[^:\s]+:(.+)$/);
    if (!match) return null;
    path = match[1];
  }
  const segment =
    path
      .replace(/\/+$/, "")
      .split("/")
      .pop()
      ?.replace(/\.git$/, "") ?? "";
  const safe = segment.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  return safe && safe !== ".." ? safe : null;
}

function parentPath(path: string) {
  return path.replace(/[\\/]+$/, "").replace(/[\\/][^\\/]+$/, "");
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
            one-step Install Pivan.pkg path first, then rechecked here.
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={onRetry} disabled={busy}>
          {busy ? "Checking…" : "Retry checks"}
        </button>
      </div>
      {requiredFailures > 0 ? (
        <div className="workspace-setup-message warning">
          {requiredFailures} required check{requiredFailures === 1 ? "" : "s"} need action before
          Pivan can run reliably.
        </div>
      ) : null}
      <div className="workspace-setup-message">
        Run the one-step <strong>Install Pivan.pkg</strong> installer to install Pivan and set up
        Git, GitHub CLI, Node/npm, and Python 3 in one flow. Pi is bundled with the app for GUI RPC
        sessions; the terminal <code>pi</code> command is optional and can be installed separately.
        Authentication remains interactive and operator-owned; retry these checks after the
        installer finishes.
        <button
          type="button"
          className="secondary-button inline-action"
          onClick={() => void openUrl(UNIFIED_INSTALLER_DOCS_URL)}
        >
          Open installer docs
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
  const [cloneRemote, setCloneRemote] = useState("");
  const [cloneTarget, setCloneTarget] = useState("");
  const [cloneTargetTouched, setCloneTargetTouched] = useState(false);
  const [createTarget, setCreateTarget] = useState("");
  const [validation, setValidation] = useState<WorkspaceValidationResult | null>(null);
  const [clonePlan, setClonePlan] = useState<WorkspaceClonePlan | null>(null);
  const [cloneValidation, setCloneValidation] = useState<WorkspaceValidationResult | null>(null);
  const [scaffoldPlan, setScaffoldPlan] = useState<WorkspaceScaffoldPlan | null>(null);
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
        if (state.workspaceRoot) {
          setSelectedPath(state.workspaceRoot);
          setValidation(state.validation);
        }
        setCloneRemote(state.cloneRemote);
        setCloneTarget(state.recommendedPath);
        setCreateTarget(state.recommendedPath);
        setClonePlan({
          remote: state.cloneRemote,
          targetPath: state.recommendedPath,
          parentPath: "",
          command: state.cloneCommand,
          canClone: false,
          targetExists: false,
          errors: [],
        });
        void prepareWorkspaceScaffold(state.recommendedPath)
          .then(setScaffoldPlan)
          .catch(() => undefined);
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
    return "Enter a Git SSH or HTTPS remote and review the exact clone command";
  }, [clonePlan, setupState]);

  const rememberedWorkspace = Boolean(
    setupState?.hasWorkspace && setupState.workspaceRoot && setupState.validation?.valid,
  );
  const activeWorkspaceForChecks = validation?.valid ? selectedPath : setupState?.workspaceRoot;
  const startupReadiness = useMemo(
    () =>
      evaluateStartupReadiness({
        setupState,
        prerequisiteReport,
        piReport,
        prerequisiteBusy: checksBusy,
        piBusy,
      }),
    [checksBusy, piBusy, piReport, prerequisiteReport, setupState],
  );
  const heroEyebrow = rememberedWorkspace ? "Workspace startup" : "First-run setup";
  const heroTitle = rememberedWorkspace
    ? "Opening your remembered Pivan workspace"
    : "Set up Pivan in a few safe steps";
  const heroDescription = rememberedWorkspace
    ? "Pivan found your saved workspace selection. Review startup readiness for that root without choosing or reconnecting the workspace again."
    : "Connect a compatible Pivan workspace repository, review local prerequisites, and confirm Pi is ready before starting an AI-backed Pivan session.";

  useEffect(() => {
    captureStartupDiagnostics(startupReadiness);
  }, [startupReadiness]);

  useEffect(() => {
    if (startupReadiness.ready && setupState?.hasWorkspace) {
      onStartupReady?.();
    }
  }, [onStartupReady, setupState?.hasWorkspace, startupReadiness.ready]);

  const refreshConnectedSetupState = async (summary: WorkspaceSummary) => {
    const refreshed = await getWorkspaceSetupState();
    setSetupState(refreshed);
    setSelectedPath(summary.root);
    setValidation(refreshed.validation);
    return refreshed;
  };

  const validateSelectedPath = async (path: string) => {
    const result = await validateWorkspaceRoot(path);
    setValidation(result);
    setMessage(
      result.valid
        ? "Workspace markers look good. You can connect this folder."
        : "This folder is not a compatible Pivan workspace yet.",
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
        setMessage("Choose a folder to validate an existing Pivan workspace.");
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
      const summary = await selectWorkspaceRoot(selectedPath);
      await refreshConnectedSetupState(summary);
      onWorkspaceReady(summary);
    } catch (error) {
      setMessage(formatError(error, "connect workspace"));
    } finally {
      setBusy(false);
    }
  };

  const prepareCloneTarget = async (targetPath: string, remote = cloneRemote) => {
    const plan = await prepareWorkspaceClone(targetPath, remote);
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
      const selectedParent = await pickDirectory("Choose destination folder for repository clone");
      if (!selectedParent) {
        setMessage("Choose a destination folder before reviewing the clone command.");
        return;
      }
      const targetPath = joinPath(
        selectedParent,
        repositoryNameFromRemote(cloneRemote) ?? lastPathSegment(setupState?.recommendedPath),
      );
      setCloneTarget(targetPath);
      setCloneTargetTouched(false);
      setClonePlan(null);
      setCloneValidation(null);
      await prepareCloneTarget(targetPath, cloneRemote);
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
      await prepareCloneTarget(cloneTarget, cloneRemote);
    } catch (error) {
      setMessage(formatError(error, "prepare clone"));
    } finally {
      setBusy(false);
    }
  };

  const handleCloneRemoteChange = (remote: string) => {
    setCloneRemote(remote);
    setClonePlan(null);
    setCloneValidation(null);
    if (!cloneTargetTouched) {
      const name = repositoryNameFromRemote(remote);
      const base = parentPath(cloneTarget || setupState?.recommendedPath || "");
      if (name && base) setCloneTarget(joinPath(base, name));
    }
  };

  const handleCloneTargetChange = (targetPath: string) => {
    setCloneTarget(targetPath);
    setCloneTargetTouched(true);
    setClonePlan(null);
    setCloneValidation(null);
  };

  const handleClone = async () => {
    if (!clonePlan) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await cloneWorkspace(clonePlan.targetPath, true, clonePlan.remote);
      if (!result.selected || !result.workspace) {
        setCloneValidation(result.validation);
        setMessage(
          `Clone completed, but the repository is not a compatible Pivan workspace. The cloned files were retained at ${result.targetPath}.`,
        );
        return;
      }
      await refreshConnectedSetupState(result.workspace);
      onWorkspaceReady(result.workspace);
    } catch (error) {
      setMessage(formatError(error, "clone workspace"));
    } finally {
      setBusy(false);
    }
  };

  const prepareScaffoldTarget = async (targetPath: string) => {
    const plan = await prepareWorkspaceScaffold(targetPath);
    setScaffoldPlan(plan);
    setMessage(
      plan.canCreate
        ? "Review the scaffold summary, then confirm only if this empty destination is correct."
        : "Scaffold destination needs attention before Pivan can create files.",
    );
  };

  const handlePickCreateDestination = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const parentPath = await pickDirectory("Choose destination folder for new Pivan workspace");
      if (!parentPath) {
        setMessage("Choose a destination folder before reviewing the workspace scaffold.");
        return;
      }
      const targetPath = joinPath(parentPath, lastPathSegment(setupState?.recommendedPath));
      setCreateTarget(targetPath);
      setScaffoldPlan(null);
      await prepareScaffoldTarget(targetPath);
    } catch (error) {
      setMessage(formatError(error, "choose scaffold destination"));
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareScaffold = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await prepareScaffoldTarget(createTarget);
    } catch (error) {
      setMessage(formatError(error, "prepare workspace scaffold"));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateScaffold = async () => {
    if (!scaffoldPlan) return;
    setBusy(true);
    setMessage(null);
    try {
      const summary = await createWorkspaceScaffold(scaffoldPlan.targetPath, true);
      await refreshConnectedSetupState(summary);
      onWorkspaceReady(summary);
    } catch (error) {
      setMessage(formatError(error, "create workspace scaffold"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className={`workspace-setup-wizard${continuedAnyway ? " startup-readiness-continued" : ""}`}
      aria-label={
        rememberedWorkspace
          ? "Startup readiness for remembered workspace"
          : "Startup readiness setup wizard"
      }
    >
      <div className="workspace-setup-shell">
        <header className="workspace-setup-hero">
          <div>
            <div className="workspace-setup-eyebrow">{heroEyebrow}</div>
            <h1>{heroTitle}</h1>
            <p>{heroDescription}</p>
          </div>
          <ol className="workspace-setup-steps" aria-label="Startup readiness steps">
            <li className="active">
              {rememberedWorkspace ? "1 Workspace remembered" : "1 Workspace"}
            </li>
            <li>2 Prerequisites</li>
            <li>3 Pi readiness</li>
          </ol>
        </header>

        <section className="startup-readiness-banner" aria-label="Startup readiness gate">
          <div>
            <div className="workspace-setup-eyebrow">Startup readiness gate</div>
            <h2>
              {startupReadiness.ready
                ? "Ready to open Pivan"
                : "Readiness checks must pass before startup"}
            </h2>
            <p>
              Pivan checks workspace, Git/GitHub, Pi RPC/model readiness, and harness validation on
              every launch. Missing software routes to the one-step Install Pivan.pkg path;
              auth/model setup stays interactive. Warning-only Python, Node.js, npm, Pi CLI/RPC
              probe, and degraded default-model checks stay visible but do not block startup.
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
          {startupReadiness.warnings.length ? (
            <div className="startup-readiness-blockers warnings" aria-label="Startup warnings">
              {startupReadiness.warnings.map((warning) => (
                <article key={`warning:${warning.id}`}>
                  <strong>Startup warning: {warning.title}</strong>
                  <span>{warning.status}</span>
                  <p>{warning.explanation}</p>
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
                  <h2>
                    {rememberedWorkspace
                      ? "Remembered workspace is selected"
                      : "Connect your Pivan workspace"}
                  </h2>
                  <p>
                    {rememberedWorkspace
                      ? "Pivan found your durable workspace selection and is checking startup readiness for that root."
                      : "Pivan stores task state, commands, scripts, and harness rules in a compatible versioned workspace repository."}
                  </p>
                </div>
              </div>
              {rememberedWorkspace ? (
                <div className="workspace-setup-panel remembered-workspace-panel">
                  <div
                    className="workspace-selected-folder"
                    aria-label="Remembered workspace folder"
                  >
                    <span>Remembered workspace</span>
                    <code>{setupState?.workspaceRoot}</code>
                  </div>
                  <MarkerList validation={setupState?.validation ?? null} />
                </div>
              ) : (
                <>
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
                    <button
                      type="button"
                      className={step === "create" ? "active" : ""}
                      onClick={() => setStep("create")}
                    >
                      Create new workspace
                    </button>
                  </div>

                  {step === "select" ? (
                    <div className="workspace-setup-panel">
                      <div className="workspace-picker-card">
                        <div>
                          <h3>Pick the existing workspace folder</h3>
                          <p>
                            Use the native folder picker and select a Pivan workspace checkout.
                            Pivan validates the canonical folder markers before enabling connect.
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
                      <div
                        className="workspace-selected-folder"
                        aria-label="Selected workspace folder"
                      >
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
                  ) : null}

                  {step === "clone" ? (
                    <div className="workspace-setup-panel">
                      <div className="workspace-picker-card">
                        <div>
                          <h3>Clone a compatible workspace repository</h3>
                          <p>
                            Enter an SSH or HTTPS Git remote from any host. Pivan derives a safe
                            folder name, lets you edit the exact target, and validates workspace
                            markers after cloning.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={handlePickCloneDestination}
                          disabled={busy}
                        >
                          {busy ? "Opening…" : "Choose parent folder…"}
                        </button>
                      </div>
                      <div className="workspace-clone-fields">
                        <label>
                          <span>Git remote (SSH or HTTPS)</span>
                          <input
                            aria-label="Git clone remote"
                            type="text"
                            value={cloneRemote}
                            onChange={(event) => handleCloneRemoteChange(event.currentTarget.value)}
                            placeholder="git@code.example:team/pivan-workspace.git"
                            autoComplete="off"
                            spellCheck={false}
                            disabled={busy}
                          />
                        </label>
                        <label>
                          <span>Exact clone target</span>
                          <input
                            aria-label="Clone target path"
                            type="text"
                            value={cloneTarget}
                            onChange={(event) => handleCloneTargetChange(event.currentTarget.value)}
                            placeholder="/Users/you/IdeaProjects/pivan-workspace"
                            autoComplete="off"
                            spellCheck={false}
                            disabled={busy}
                          />
                        </label>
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
                          disabled={
                            busy ||
                            cloneRemote.trim().length === 0 ||
                            cloneTarget.trim().length === 0
                          }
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
                      {cloneValidation ? (
                        <div
                          className="workspace-clone-compatibility"
                          aria-label="Cloned workspace compatibility"
                        >
                          <strong>Cloned repository retained, but not connected</strong>
                          <code>{cloneValidation.path}</code>
                          <MarkerList validation={cloneValidation} />
                          {cloneValidation.errors.length ? (
                            <ul className="workspace-setup-errors">
                              {cloneValidation.errors.map((error) => (
                                <li key={error}>{error}</li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ) : null}
                      <p className="workspace-setup-note">
                        Clone is a mutating setup action and uses separate process arguments, never
                        shell interpolation. It runs only after this view shows the remote, exact
                        target, and command. Incompatible cloned files remain at the target for
                        operator review.
                      </p>
                    </div>
                  ) : null}

                  {step === "create" ? (
                    <div className="workspace-setup-panel">
                      <div className="workspace-picker-card">
                        <div>
                          <h3>Create a fresh local Pivan workspace</h3>
                          <p>
                            Choose an empty or nonexistent destination. Pivan copies the
                            app-maintained scaffold, initializes local git, and does not configure a
                            remote.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="primary-button"
                          onClick={handlePickCreateDestination}
                          disabled={busy}
                        >
                          {busy ? "Opening…" : "Choose destination…"}
                        </button>
                      </div>
                      <div
                        className="workspace-selected-folder"
                        aria-label="Scaffold target folder"
                      >
                        <span>Scaffold target folder</span>
                        <code>{createTarget || "No destination selected yet"}</code>
                      </div>
                      <div className="workspace-setup-command" aria-label="Scaffold summary">
                        <span>Scaffold summary</span>
                        <code>
                          {scaffoldPlan
                            ? `${scaffoldPlan.fileCount} files and ${scaffoldPlan.directoryCount} folders; local git only, no remote`
                            : "Review scaffold contents before creating files"}
                        </code>
                      </div>
                      {scaffoldPlan?.entries.length ? (
                        <ul className="workspace-scaffold-preview" aria-label="Scaffold preview">
                          {scaffoldPlan.entries.slice(0, 12).map((entry) => (
                            <li key={`${entry.kind}:${entry.path}`}>
                              <code>{entry.path}</code> <span>{entry.kind}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {scaffoldPlan?.errors.length ? (
                        <ul className="workspace-setup-errors">
                          {scaffoldPlan.errors.map((error) => (
                            <li key={error}>{error}</li>
                          ))}
                        </ul>
                      ) : null}
                      <div className="workspace-setup-actions">
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={handlePrepareScaffold}
                          disabled={busy || createTarget.trim().length === 0}
                        >
                          Recheck scaffold
                        </button>
                        <button
                          type="button"
                          className="primary-button"
                          onClick={handleCreateScaffold}
                          disabled={busy || !scaffoldPlan?.canCreate}
                        >
                          Create and use workspace
                        </button>
                      </div>
                      <p className="workspace-setup-note">
                        Creation refuses non-empty folders and overwrites nothing. The resulting
                        repository is initialized with local git only; no GitHub remote is created
                        or pushed.
                      </p>
                    </div>
                  ) : null}
                </>
              )}

              {message ? <div className="workspace-setup-message">{message}</div> : null}
            </div>
          </div>

          <div className="workspace-setup-secondary">
            <PrerequisitePanel
              report={prerequisiteReport}
              busy={checksBusy}
              onRetry={() => void refreshPrerequisites(activeWorkspaceForChecks)}
            />
            <PiReadinessPanel
              report={piReport}
              busy={piBusy}
              error={piError}
              onRetry={() => void refreshPiReadiness()}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
