import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useMemo, useState } from "react";
import type {
  PrerequisiteCheckReport,
  PrerequisiteCheckResult,
  WorkspaceClonePlan,
  WorkspaceSetupState,
  WorkspaceValidationResult,
} from "../types";
import {
  cloneWorkspace,
  getWorkspaceSetupState,
  prepareWorkspaceClone,
  runPrerequisiteChecks,
  selectWorkspaceRoot,
  validateWorkspaceRoot,
} from "../services/workspace";
import { formatError } from "../lib/format";
import { PiReadinessPanel } from "./PiReadinessPanel";

type SetupStep = "select" | "clone";

type WorkspaceSetupWizardProps = {
  onWorkspaceReady: () => void;
};

function formatCommand(command: string[]) {
  return command.map((part) => (part.includes(" ") ? JSON.stringify(part) : part)).join(" ");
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
      {check.command ? (
        <div className="workspace-check-command">
          <span>Check</span>
          <code>{check.command}</code>
        </div>
      ) : null}
      {check.outputSummary ? <pre>{check.outputSummary}</pre> : null}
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
            Checks are read-only, bounded, and retryable. Required blockers are separated from
            warnings such as optional GitHub CLI readiness.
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

export function WorkspaceSetupWizard({ onWorkspaceReady }: WorkspaceSetupWizardProps) {
  const [setupState, setSetupState] = useState<WorkspaceSetupState | null>(null);
  const [step, setStep] = useState<SetupStep>("select");
  const [selectedPath, setSelectedPath] = useState("");
  const [cloneTarget, setCloneTarget] = useState("");
  const [validation, setValidation] = useState<WorkspaceValidationResult | null>(null);
  const [clonePlan, setClonePlan] = useState<WorkspaceClonePlan | null>(null);
  const [prerequisiteReport, setPrerequisiteReport] = useState<PrerequisiteCheckReport | null>(
    null,
  );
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

  const handleValidateSelected = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await validateWorkspaceRoot(selectedPath);
      setValidation(result);
      setMessage(
        result.valid
          ? "Workspace markers look good. You can connect this folder."
          : "This folder is not a valid km-repo-tasks workspace yet.",
      );
      if (result.valid) {
        await refreshPrerequisites(selectedPath);
      }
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

  const handlePrepareClone = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const plan = await prepareWorkspaceClone(cloneTarget, setupState?.cloneRemote);
      setClonePlan(plan);
      setMessage(
        plan.canClone
          ? "Review the command below, then confirm only if this target path is correct."
          : "Clone target needs attention before git clone can run.",
      );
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
    <section className="workspace-setup-wizard" aria-label="First-run workspace setup wizard">
      <div className="workspace-setup-card">
        <div className="workspace-setup-eyebrow">First-run setup</div>
        <h1>Connect your RepoHub workspace</h1>
        <p>
          RepoHub GUI is installed. Next, connect the <code>km-repo-tasks</code> workspace that
          stores task state, commands, scripts, and harness rules.
        </p>
        <div className="workspace-setup-tabs" role="tablist" aria-label="Workspace setup options">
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
            <label>
              Existing <code>km-repo-tasks</code> folder
              <input
                value={selectedPath}
                onChange={(event) => setSelectedPath(event.target.value)}
                placeholder={setupState?.recommendedPath ?? "~/IdeaProjects/km-repo-tasks"}
              />
            </label>
            <div className="workspace-setup-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={handleValidateSelected}
                disabled={busy || selectedPath.trim().length === 0}
              >
                Validate folder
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
            <label>
              Clone target path
              <input
                value={cloneTarget}
                onChange={(event) => setCloneTarget(event.target.value)}
                placeholder={setupState?.recommendedPath ?? "~/IdeaProjects/km-repo-tasks"}
              />
            </label>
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
                Review clone command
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
              Clone is the only mutating setup action here, and it runs only after this confirmation
              page shows the remote, target path, and exact command.
            </p>
          </div>
        )}

        {message ? <div className="workspace-setup-message">{message}</div> : null}
      </div>

      <PrerequisitePanel
        report={prerequisiteReport}
        busy={checksBusy}
        onRetry={() => void refreshPrerequisites(activeWorkspaceForChecks)}
      />
      <PiReadinessPanel />
    </section>
  );
}
