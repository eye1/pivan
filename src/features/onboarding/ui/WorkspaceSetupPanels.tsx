import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import type {
  PrerequisiteCheckResult,
  WorkspaceValidationResult,
} from "../../../shared/onboarding";
import type { WorkspaceSetupFlow } from "../hooks/useWorkspaceSetupFlow";
import { runGithubAuthSetupGit } from "../../../services/workspace";
import { PiReadinessPanel } from "./PiReadinessPanel";

const UNIFIED_INSTALLER_DOCS_URL = "https://github.com/eye1/pivan/blob/main/SETUP.md#install";

type StartupReadinessBannerProps = {
  flow: WorkspaceSetupFlow;
  onContinueAnyway?: () => void;
  continuedAnyway: boolean;
};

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
  const showGitHubFallbacks = check.id === "gh-auth" || check.id === "github-access";
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const handleSetupGit = async () => {
    if (
      !window.confirm(
        "Run `gh auth setup-git` now? This changes your Git credential configuration so GitHub CLI can provide HTTPS credentials. Complete `gh auth login` first if needed.",
      )
    ) {
      setActionMessage(
        "GitHub setup-git action cancelled; terminal fallback commands are still copyable.",
      );
      return;
    }
    setActionBusy(true);
    setActionMessage(null);
    try {
      const result = await runGithubAuthSetupGit(true);
      setActionMessage(result.outputSummary ?? result.explanation);
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setActionBusy(false);
    }
  };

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
        {showGitHubFallbacks ? (
          <>
            <button
              type="button"
              className="secondary-button"
              onClick={() => copyText("gh auth login")}
            >
              Copy gh auth login
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => copyText("gh auth setup-git")}
            >
              Copy gh auth setup-git
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => void handleSetupGit()}
              disabled={actionBusy}
            >
              {actionBusy ? "Running setup-git…" : "Run gh setup-git"}
            </button>
          </>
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
      {actionMessage ? <div className="workspace-setup-message">{actionMessage}</div> : null}
    </article>
  );
}

function PrerequisitePanel({ flow }: { flow: WorkspaceSetupFlow }) {
  const report = flow.readiness.prerequisiteReport;
  const busy = flow.readiness.checksBusy;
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
        <button
          type="button"
          className="secondary-button"
          onClick={() =>
            void flow.actions.refreshPrerequisites(flow.readiness.activeWorkspaceForChecks)
          }
          disabled={busy}
        >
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
        Git, GitHub CLI, Node.js, and Python 3 in one flow. Pi is bundled with the app for GUI RPC
        sessions; the terminal <code>pi</code> command is optional and can be installed separately.
        Authentication remains interactive and operator-owned; use the GitHub CLI fallback commands
        <code>gh auth login</code> and <code>gh auth setup-git</code> when GitHub access cards
        request them, then retry these checks after the installer or terminal setup finishes.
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

export function StartupReadinessBanner({
  flow,
  onContinueAnyway,
  continuedAnyway,
}: StartupReadinessBannerProps) {
  const { startupReadiness } = flow.readiness;
  const { setupState } = flow.workspace;

  return (
    <section className="startup-readiness-banner" aria-label="Startup readiness gate">
      <div>
        <div className="workspace-setup-eyebrow">Startup readiness gate</div>
        <h2>
          {startupReadiness.ready
            ? "Ready to open Pivan"
            : "Readiness checks must pass before startup"}
        </h2>
        <p>
          Pivan checks workspace, Git/GitHub, Python, Pi RPC/model readiness, and harness validation
          on every launch. Missing software routes to the one-step Install Pivan.pkg path;
          auth/model setup stays interactive. Warning-only Node.js, Pi CLI/RPC probe, and degraded
          default-model checks stay visible but do not block startup.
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
              <p>Open the matching readiness card below for details, retry, and next actions.</p>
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
          Continue-anyway is active for this launch only. Failed checks remain visible and retryable
          here; they are not marked healthy.
        </div>
      ) : null}
    </section>
  );
}

export function WorkspaceConnectionPanel({ flow }: { flow: WorkspaceSetupFlow }) {
  const workspace = flow.workspace;

  return (
    <div className="workspace-setup-card">
      <div className="workspace-setup-card-heading">
        <div className="workspace-setup-step-badge">1</div>
        <div>
          <div className="workspace-setup-eyebrow">Workspace</div>
          <h2>
            {workspace.rememberedWorkspace
              ? "Remembered workspace is selected"
              : "Connect your Pivan workspace"}
          </h2>
          <p>
            {workspace.rememberedWorkspace
              ? "Pivan found your durable workspace selection and is checking startup readiness for that root."
              : "Pivan stores task state, commands, scripts, and harness rules in a compatible versioned workspace repository."}
          </p>
        </div>
      </div>
      {!workspace.rememberedWorkspace && workspace.workspaceActionGate.blocked ? (
        <div className="workspace-setup-message warning" aria-label="Workspace action gate">
          {workspace.workspaceActionGate.checking
            ? "Checking Git, GitHub access, and Python before enabling workspace actions…"
            : workspace.workspaceActionGate.summary}
        </div>
      ) : null}
      {workspace.rememberedWorkspace ? (
        <div className="workspace-setup-panel remembered-workspace-panel">
          <div className="workspace-selected-folder" aria-label="Remembered workspace folder">
            <span>Remembered workspace</span>
            <code>{workspace.setupState?.workspaceRoot}</code>
          </div>
          <MarkerList validation={workspace.setupState?.validation ?? null} />
        </div>
      ) : (
        <>
          <WorkspaceSetupTabs flow={flow} />
          {workspace.step === "select" ? <SelectExistingPanel flow={flow} /> : null}
          {workspace.step === "clone" ? <CloneWorkspacePanel flow={flow} /> : null}
          {workspace.step === "create" ? <CreateWorkspacePanel flow={flow} /> : null}
        </>
      )}

      {workspace.message ? (
        <div className="workspace-setup-message">{workspace.message}</div>
      ) : null}
    </div>
  );
}

function WorkspaceSetupTabs({ flow }: { flow: WorkspaceSetupFlow }) {
  return (
    <div className="workspace-setup-tabs" role="tablist" aria-label="Workspace setup options">
      <button
        type="button"
        className={flow.workspace.step === "select" ? "active" : ""}
        onClick={() => flow.actions.setStep("select")}
      >
        Select existing
      </button>
      <button
        type="button"
        className={flow.workspace.step === "clone" ? "active" : ""}
        onClick={() => flow.actions.setStep("clone")}
      >
        Clone workspace
      </button>
      <button
        type="button"
        className={flow.workspace.step === "create" ? "active" : ""}
        onClick={() => flow.actions.setStep("create")}
      >
        Create new workspace
      </button>
    </div>
  );
}

function SelectExistingPanel({ flow }: { flow: WorkspaceSetupFlow }) {
  const { workspace, actions } = flow;

  return (
    <div className="workspace-setup-panel">
      <div className="workspace-picker-card">
        <div>
          <h3>Pick the existing workspace folder</h3>
          <p>
            Use the native folder picker and select a Pivan workspace checkout. Pivan validates the
            canonical folder markers before enabling connect.
          </p>
        </div>
        <button
          type="button"
          className="primary-button"
          onClick={() => void actions.handlePickSelected()}
          disabled={workspace.busy || workspace.workspaceActionGate.blocked}
        >
          {workspace.busy ? "Opening…" : "Choose folder…"}
        </button>
      </div>
      <div className="workspace-selected-folder" aria-label="Selected workspace folder">
        <span>Selected folder</span>
        <code>{workspace.selectedPath || "No folder selected yet"}</code>
      </div>
      <div className="workspace-setup-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={() => void actions.handleValidateSelected()}
          disabled={
            workspace.busy ||
            workspace.workspaceActionGate.blocked ||
            workspace.selectedPath.trim().length === 0
          }
        >
          Recheck selected folder
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void actions.handleConnectSelected()}
          disabled={
            workspace.busy || workspace.workspaceActionGate.blocked || !workspace.validation?.valid
          }
        >
          Use this workspace
        </button>
      </div>
      <MarkerList validation={workspace.validation} />
    </div>
  );
}

function CloneWorkspacePanel({ flow }: { flow: WorkspaceSetupFlow }) {
  const { workspace, actions } = flow;

  return (
    <div className="workspace-setup-panel">
      <div className="workspace-picker-card">
        <div>
          <h3>Clone a compatible workspace repository</h3>
          <p>
            Enter an SSH or HTTPS Git remote from any host. Pivan derives a safe folder name, lets
            you edit the exact target, and validates workspace markers after cloning.
          </p>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => void actions.handlePickCloneDestination()}
          disabled={workspace.busy || workspace.workspaceActionGate.blocked}
        >
          {workspace.busy ? "Opening…" : "Choose parent folder…"}
        </button>
      </div>
      <div className="workspace-clone-fields">
        <label>
          <span>Git remote (SSH or HTTPS)</span>
          <input
            aria-label="Git clone remote"
            type="text"
            value={workspace.cloneRemote}
            onChange={(event) => actions.handleCloneRemoteChange(event.currentTarget.value)}
            placeholder="git@code.example:team/pivan-workspace.git"
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            disabled={workspace.busy || workspace.workspaceActionGate.blocked}
          />
        </label>
        <label>
          <span>Exact clone target</span>
          <input
            aria-label="Clone target path"
            type="text"
            value={workspace.cloneTarget}
            onChange={(event) => actions.handleCloneTargetChange(event.currentTarget.value)}
            placeholder="/Users/you/IdeaProjects/pivan-workspace"
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            disabled={workspace.busy || workspace.workspaceActionGate.blocked}
          />
        </label>
      </div>
      <div className="workspace-setup-command" aria-label="Clone command preview">
        <span>Command preview</span>
        <code>{workspace.displayedCommand}</code>
      </div>
      {workspace.clonePlan?.errors.length ? (
        <ul className="workspace-setup-errors">
          {workspace.clonePlan.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}
      <div className="workspace-setup-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={() => void actions.handlePrepareClone()}
          disabled={
            workspace.busy ||
            workspace.workspaceActionGate.blocked ||
            workspace.cloneRemote.trim().length === 0 ||
            workspace.cloneTarget.trim().length === 0
          }
        >
          Recheck clone command
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void actions.handleClone()}
          disabled={
            workspace.busy ||
            workspace.workspaceActionGate.blocked ||
            !workspace.clonePlan?.canClone
          }
        >
          Confirm and run git clone
        </button>
      </div>
      {workspace.cloneValidation ? (
        <div className="workspace-clone-compatibility" aria-label="Cloned workspace compatibility">
          <strong>Cloned repository retained, but not connected</strong>
          <code>{workspace.cloneValidation.path}</code>
          <MarkerList validation={workspace.cloneValidation} />
          {workspace.cloneValidation.errors.length ? (
            <ul className="workspace-setup-errors">
              {workspace.cloneValidation.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <p className="workspace-setup-note">
        Clone is a mutating setup action and uses separate process arguments, never shell
        interpolation. It runs only after this view shows the remote, exact target, and command.
        Incompatible cloned files remain at the target for operator review.
      </p>
    </div>
  );
}

function CreateWorkspacePanel({ flow }: { flow: WorkspaceSetupFlow }) {
  const { workspace, actions } = flow;

  return (
    <div className="workspace-setup-panel">
      <div className="workspace-picker-card">
        <div>
          <h3>Create a fresh local Pivan workspace</h3>
          <p>
            Choose an empty or nonexistent destination. Pivan copies the app-maintained scaffold,
            initializes local git, and does not configure a remote.
          </p>
        </div>
        <button
          type="button"
          className="primary-button"
          onClick={() => void actions.handlePickCreateDestination()}
          disabled={workspace.busy || workspace.workspaceActionGate.blocked}
        >
          {workspace.busy ? "Opening…" : "Choose destination…"}
        </button>
      </div>
      <div className="workspace-selected-folder" aria-label="Scaffold target folder">
        <span>Scaffold target folder</span>
        <code>{workspace.createTarget || "No destination selected yet"}</code>
      </div>
      <div className="workspace-setup-command" aria-label="Scaffold summary">
        <span>Scaffold summary</span>
        <code>
          {workspace.scaffoldPlan
            ? `${workspace.scaffoldPlan.fileCount} files and ${workspace.scaffoldPlan.directoryCount} folders; local git only, no remote`
            : "Review scaffold contents before creating files"}
        </code>
      </div>
      {workspace.scaffoldPlan?.entries.length ? (
        <ul className="workspace-scaffold-preview" aria-label="Scaffold preview">
          {workspace.scaffoldPlan.entries.slice(0, 12).map((entry) => (
            <li key={`${entry.kind}:${entry.path}`}>
              <code>{entry.path}</code> <span>{entry.kind}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {workspace.scaffoldPlan?.errors.length ? (
        <ul className="workspace-setup-errors">
          {workspace.scaffoldPlan.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}
      <div className="workspace-setup-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={() => void actions.handlePrepareScaffold()}
          disabled={
            workspace.busy ||
            workspace.workspaceActionGate.blocked ||
            workspace.createTarget.trim().length === 0
          }
        >
          Recheck scaffold
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void actions.handleCreateScaffold()}
          disabled={
            workspace.busy ||
            workspace.workspaceActionGate.blocked ||
            !workspace.scaffoldPlan?.canCreate
          }
        >
          Create and use workspace
        </button>
      </div>
      <p className="workspace-setup-note">
        Creation refuses non-empty folders and overwrites nothing. The resulting repository is
        initialized with local git only; no GitHub remote is created or pushed.
      </p>
    </div>
  );
}

export function SetupReadinessPanels({
  flow,
  onOpenPiLogin,
}: {
  flow: WorkspaceSetupFlow;
  onOpenPiLogin?: () => void;
}) {
  return (
    <>
      <PrerequisitePanel flow={flow} />
      <PiReadinessPanel
        report={flow.readiness.piReport}
        busy={flow.readiness.piBusy}
        error={flow.readiness.piError}
        onRetry={() => void flow.actions.refreshPiReadiness()}
        onOpenPiLogin={onOpenPiLogin}
      />
    </>
  );
}
