import { useEffect, useMemo, useState } from "react";
import type { WorkspaceClonePlan, WorkspaceSetupState, WorkspaceValidationResult } from "../types";
import {
  cloneWorkspace,
  getWorkspaceSetupState,
  prepareWorkspaceClone,
  selectWorkspaceRoot,
  validateWorkspaceRoot,
} from "../services/workspace";
import { formatError } from "../lib/format";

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

export function WorkspaceSetupWizard({ onWorkspaceReady }: WorkspaceSetupWizardProps) {
  const [setupState, setSetupState] = useState<WorkspaceSetupState | null>(null);
  const [step, setStep] = useState<SetupStep>("select");
  const [selectedPath, setSelectedPath] = useState("");
  const [cloneTarget, setCloneTarget] = useState("");
  const [validation, setValidation] = useState<WorkspaceValidationResult | null>(null);
  const [clonePlan, setClonePlan] = useState<WorkspaceClonePlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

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
    </section>
  );
}
