import { useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  defaultKanbanDeployReleaseGateSet,
  defaultKanbanQaSmokeGateSet,
  defaultKanbanReviewPrGateSet,
  defaultPiModelCleared,
  defaultPiModelSet,
  defaultPiThinkingLevelCleared,
  defaultPiThinkingLevelSet,
  workspaceErrorSet,
  memoryIndicatorVisibleSet,
} from "../../../store/slices/uiPrefsSlice";
import {
  selectMemoryIndicatorVisible,
  selectToolBoundaryGuardEnabled,
  selectToolBoundaryGuardApplying,
  selectToolBoundaryGuardError,
  selectDefaultKanbanDeployReleaseGate,
  selectDefaultKanbanQaSmokeGate,
  selectDefaultKanbanReviewPrGate,
  selectDefaultPiModel,
  selectDefaultPiModelLabel,
  selectDefaultPiThinkingLevel,
  selectDefaultPiThinkingLevelLabel,
} from "../../../store/selectors/uiPrefsSelectors";
import { getPivanWorktreeRootInfo, resetWorkspaceAndRestart } from "../../../services/workspace";
import { applyToolBoundaryGuard } from "../../../store/thunks/toolBoundaryGuardThunks";
import { applyWorkspaceAutoSync } from "../../../store/thunks/workspaceAutoSyncThunks";
import { selectWorkspaceAutoSync } from "../../../store/selectors/uiPrefsSelectors";
import { autoSyncEnvironmentAllowed } from "../../../shared/workspaceAutoSync";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import { ModelPickerModal } from "../../session-interaction/ui/PiModelPickerModal";
import { ThinkingLevelPickerModal } from "../../session-interaction/ui/ThinkingLevelPickerModal";
import { piRpcGetAvailableModelsSnapshot } from "../../../services/piRpc";
import { getModelThinkingLevelPreview } from "../../../lib/piThinkingCapabilities";
import type { PivanWorktreeRootInfo } from "../../../types";
import type { AvailableModel } from "../../../types/piRpc";

import { PiConfigSettingsSection } from "./PiConfigSettingsSection";
import { ArtifactBackupSection } from "./ArtifactBackupSection";

export function AppSettingsModal({
  onClose,
  onRequestBackupHelp,
  initialSection = "general",
}: {
  onClose: () => void;
  onRequestBackupHelp?: () => void;
  initialSection?: "general" | "pi";
}) {
  const dispatch = useAppDispatch();
  const memoryIndicatorVisible = useAppSelector(selectMemoryIndicatorVisible);
  const toolBoundaryGuardEnabled = useAppSelector(selectToolBoundaryGuardEnabled);
  const toolBoundaryGuardApplying = useAppSelector(selectToolBoundaryGuardApplying);
  const toolBoundaryGuardError = useAppSelector(selectToolBoundaryGuardError);
  const defaultKanbanQaSmokeGate = useAppSelector(selectDefaultKanbanQaSmokeGate);
  const defaultKanbanReviewPrGate = useAppSelector(selectDefaultKanbanReviewPrGate);
  const defaultKanbanDeployReleaseGate = useAppSelector(selectDefaultKanbanDeployReleaseGate);
  const defaultPiModel = useAppSelector(selectDefaultPiModel);
  const defaultPiModelLabel = useAppSelector(selectDefaultPiModelLabel);
  const defaultPiThinkingLevel = useAppSelector(selectDefaultPiThinkingLevel);
  const defaultPiThinkingLevelLabel = useAppSelector(selectDefaultPiThinkingLevelLabel);
  const workspaceRoot = useAppSelector((s) => s.workspace.summary?.root ?? null);
  const autoSync = useAppSelector(selectWorkspaceAutoSync);
  const autoSyncReady = autoSync.root === workspaceRoot && autoSync.value !== null;
  const activePiSessionCount = useAppSelector((s) => s.harness.piRpcSessionIds.length);
  const [workspaceActionBusy, setWorkspaceActionBusy] = useState(false);
  const [workspaceActionMessage, setWorkspaceActionMessage] = useState<string | null>(null);
  const [resetConfirmationOpen, setResetConfirmationOpen] = useState(false);
  const [modelPickerModels, setModelPickerModels] = useState<AvailableModel[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelPickerLoading, setModelPickerLoading] = useState(false);
  const [thinkingLevels, setThinkingLevels] = useState<readonly string[]>([]);
  const [thinkingPickerOpen, setThinkingPickerOpen] = useState(false);
  const [thinkingPickerLoading, setThinkingPickerLoading] = useState(false);
  const [worktreeRootInfo, setWorktreeRootInfo] = useState<PivanWorktreeRootInfo | null>(null);

  useModalEscapeClose(() => {
    if (resetConfirmationOpen) {
      setResetConfirmationOpen(false);
    } else {
      onClose();
    }
  }, !workspaceActionBusy);

  useEffect(() => {
    let cancelled = false;
    getPivanWorktreeRootInfo()
      .then((info) => {
        if (!cancelled) setWorktreeRootInfo(info);
      })
      .catch(() => {
        if (!cancelled) setWorktreeRootInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleResetWorkspaceConfirmed() {
    if (workspaceActionBusy) return;
    setWorkspaceActionBusy(true);
    setWorkspaceActionMessage(null);
    try {
      await resetWorkspaceAndRestart();
      setWorkspaceActionMessage("Workspace selection cleared. Restarting Pivan…");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorkspaceActionMessage(`Failed to reset workspace selection: ${message}`);
      setResetConfirmationOpen(false);
      setWorkspaceActionBusy(false);
    }
  }

  async function openDefaultModelPicker() {
    setModelPickerLoading(true);
    try {
      const snapshot = await piRpcGetAvailableModelsSnapshot();
      setModelPickerModels(snapshot.models ?? []);
      setModelPickerOpen(true);
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dispatch(workspaceErrorSet(`Failed to load Pi models for default model setting: ${message}`));
    } finally {
      setModelPickerLoading(false);
    }
  }

  async function openDefaultThinkingPicker() {
    setThinkingPickerLoading(true);
    try {
      const snapshot = await piRpcGetAvailableModelsSnapshot();
      const targetModel = defaultPiModel
        ? (snapshot.models ?? []).find(
            (model) => model.provider === defaultPiModel.provider && model.id === defaultPiModel.id,
          )
        : null;
      const preview = getModelThinkingLevelPreview(targetModel);
      setThinkingLevels(preview.exact ? preview.levels : []);
      if (preview.exact) {
        dispatch(workspaceErrorSet(null));
        setThinkingPickerOpen(true);
      } else {
        dispatch(
          workspaceErrorSet(
            defaultPiModel
              ? `Thinking choices are unavailable for ${defaultPiModelLabel}; leave the default unset or it will be verified after session start. ${preview.reason ?? ""}`
              : "Choose a default Pi model before selecting a model-aware default thinking level, or leave thinking at Pi default.",
          ),
        );
      }
    } catch (error) {
      setThinkingLevels([]);
      const message = error instanceof Error ? error.message : String(error);
      dispatch(
        workspaceErrorSet(
          `Pi thinking capabilities unavailable; using Pi default when needed. ${message}`,
        ),
      );
    } finally {
      setThinkingPickerLoading(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (resetConfirmationOpen) {
          if (!workspaceActionBusy) setResetConfirmationOpen(false);
        } else {
          onClose();
        }
      }}
      role="presentation"
    >
      <div
        className="modal-card app-settings-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
      >
        <div className="app-settings-scroll-body">
          <div className="dialog-hero app-settings-hero">
            <span className="dialog-eyebrow">Pivan</span>
            <h2 id="app-settings-title" className="hero-title modal-title">
              App Settings
            </h2>
            <p className="app-settings-intro">
              Restart-persistent Pivan preferences for GUI-launched sessions. Changes apply
              according to each setting’s scope.
            </p>
          </div>

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-display-title"
          >
            <h3 id="app-settings-display-title" className="app-settings-section-title">
              Display
            </h3>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Show memory indicator</span>
                <span id="memory-indicator-description" className="app-setting-description">
                  Collection continues while hidden. History covers up to 24 hours in the current
                  app run only; it resets when Pivan restarts. Only this visibility choice is saved.
                </span>
              </span>
              <input
                type="checkbox"
                aria-label="Show memory indicator"
                aria-describedby="memory-indicator-description"
                checked={memoryIndicatorVisible}
                onChange={(e) => dispatch(memoryIndicatorVisibleSet(e.target.checked))}
              />
            </label>
          </section>

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-tool-boundary-title"
          >
            <h3 id="app-settings-tool-boundary-title" className="app-settings-section-title">
              Tool safety
            </h3>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Tool-boundary guard</span>
                <span id="tool-boundary-description" className="app-setting-description">
                  Applies to the next tool call in all GUI AI sessions, including Kanban and resumed
                  sessions. Turning off removes only this guard’s blocks and warnings and may
                  trigger macOS privacy prompts. Other policies and permissions remain unchanged.
                  Saved across restarts when local storage is available.
                </span>
              </span>
              <input
                type="checkbox"
                aria-label="Tool-boundary guard"
                aria-describedby="tool-boundary-description"
                checked={toolBoundaryGuardEnabled}
                disabled={toolBoundaryGuardApplying}
                onChange={(e) => void dispatch(applyToolBoundaryGuard(e.target.checked))}
              />
            </label>
            {toolBoundaryGuardApplying && <p role="status">Applying guard preference…</p>}
            {toolBoundaryGuardError && (
              <div role="alert">
                <p>{toolBoundaryGuardError}</p>
                <button type="button" onClick={() => void dispatch(applyToolBoundaryGuard())}>
                  Retry guard preference
                </button>
              </div>
            )}
          </section>

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-kanban-title"
          >
            <h3 id="app-settings-kanban-title" className="app-settings-section-title">
              Kanban
            </h3>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Default QA manual smoke confirmation gate</span>
                <span className="app-setting-description">
                  Preselect the QA manual smoke HITL gate when opening a Kanban Start task dialog.
                  You can still toggle it for each run.
                </span>
              </span>
              <input
                type="checkbox"
                checked={defaultKanbanQaSmokeGate}
                onChange={(e) => dispatch(defaultKanbanQaSmokeGateSet(e.target.checked))}
              />
            </label>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">
                  Default Review/PR approval before merge gate
                </span>
                <span className="app-setting-description">
                  Preselect the Review/PR approval HITL gate when opening a Kanban Start task
                  dialog. You can still toggle it for each run.
                </span>
              </span>
              <input
                type="checkbox"
                checked={defaultKanbanReviewPrGate}
                onChange={(e) => dispatch(defaultKanbanReviewPrGateSet(e.target.checked))}
              />
            </label>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Default deploy/release approval gate</span>
                <span className="app-setting-description">
                  Preselect the deploy/release HITL gate when a run must stop before a
                  deployment-triggering merge or deploy/release action. You can still toggle it for
                  each run.
                </span>
              </span>
              <input
                type="checkbox"
                checked={defaultKanbanDeployReleaseGate}
                onChange={(e) => dispatch(defaultKanbanDeployReleaseGateSet(e.target.checked))}
              />
            </label>
          </section>

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-workspace-title"
          >
            <h3 id="app-settings-workspace-title" className="app-settings-section-title">
              Workspace
            </h3>
            <div className="app-setting-row app-setting-action-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Selected workspace</span>
                <span className="app-setting-description">
                  {workspaceRoot
                    ? `Pivan remembers ${workspaceRoot} across restarts. Resetting forgets this selection but does not delete workspace files.`
                    : "No workspace selected yet. Use startup setup to connect, clone, or create a workspace."}
                </span>
              </span>
              <span className="app-setting-actions">
                <button
                  type="button"
                  className="secondary-button compact-button destructive-button"
                  onClick={() => {
                    setWorkspaceActionMessage(null);
                    setResetConfirmationOpen(true);
                  }}
                  disabled={workspaceActionBusy}
                >
                  {workspaceActionBusy ? "Resetting…" : "Reset workspace"}
                </button>
              </span>
            </div>
            <div className="app-setting-row app-setting-action-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Task worktree root</span>
                <span className="app-setting-description">
                  New Pivan-managed task worktrees default to the app-owned Application Support
                  root.
                </span>
              </span>
              <span className="app-setting-actions app-setting-actions--stacked">
                <span className="app-setting-value app-setting-value--path">
                  {worktreeRootInfo?.root ?? "Loading worktree root…"}
                </span>
              </span>
            </div>
            {activePiSessionCount > 0 ? (
              <div className="workspace-setup-message workspace-setup-message--warning">
                Reset is available while {activePiSessionCount} GUI AI session
                {activePiSessionCount === 1 ? " is" : "s are"} registered. Confirming reset will end
                {activePiSessionCount === 1 ? " that session" : " those sessions"} during restart.
              </div>
            ) : null}
            {workspaceActionMessage ? (
              <div className="workspace-setup-message">{workspaceActionMessage}</div>
            ) : null}
          </section>

          <section
            className="app-settings-section app-settings-section-card app-settings-workspace-git"
            aria-labelledby="workspace-auto-sync-title"
          >
            <h3 id="workspace-auto-sync-title" className="app-settings-section-title">
              Workspace Git
            </h3>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Automatic workspace Git sync</span>
                <span id="workspace-auto-sync-description" className="app-setting-description">
                  Automatically commit, pull and push eligible workspace state. Saved locally for
                  this workspace only. Git status, diffs, manual actions and source-repository
                  workflows remain available. Turning off lets an already running Git operation
                  finish safely.
                </span>
              </span>
              <input
                type="checkbox"
                aria-label="Automatic workspace Git sync"
                aria-describedby="workspace-auto-sync-description"
                checked={autoSyncReady && autoSync.value?.enabled === true}
                disabled={!workspaceRoot || !autoSyncReady || autoSync.applying || !!autoSync.error}
                onChange={(event) => void dispatch(applyWorkspaceAutoSync(event.target.checked))}
              />
            </label>
            <p className="app-setting-description">
              {workspaceRoot ?? "Select a workspace to configure automatic sync."}
            </p>
            {autoSync.applying && <p role="status">Applying automatic sync preference…</p>}
            {autoSync.error && (
              <div role="alert">
                <p>Automatic sync is paused: {autoSync.error}</p>
                <button type="button" onClick={() => void dispatch(applyWorkspaceAutoSync())}>
                  Reload sync preference
                </button>
              </div>
            )}
            {!autoSync.applying &&
              !autoSync.error &&
              autoSyncReady &&
              !autoSyncEnvironmentAllowed(import.meta.env) && (
                <p role="status">
                  Automatic sync is inactive in this dev build; VITE_PIVAN_DEV_NATIVE_GIT_SYNC=1 is
                  also required.
                </p>
              )}
          </section>

          <ArtifactBackupSection onRequestHelp={onRequestBackupHelp} />

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-pi-title"
          >
            <h3 id="app-settings-pi-title" className="app-settings-section-title">
              AI sessions
            </h3>
            <div className="app-setting-row app-setting-action-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Default Pi model</span>
                <span className="app-setting-description">
                  {defaultPiModel
                    ? `New GUI-launched AI sessions use ${defaultPiModelLabel} when available.`
                    : "Use Pi's configured default unless you choose a GUI-local default model."}
                </span>
              </span>
              <span className="app-setting-actions">
                <span className="app-setting-value">{defaultPiModelLabel}</span>
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => void openDefaultModelPicker()}
                  disabled={modelPickerLoading}
                >
                  {modelPickerLoading ? "Loading…" : "Choose"}
                </button>
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => dispatch(defaultPiModelCleared())}
                  disabled={!defaultPiModel}
                >
                  Use Pi default
                </button>
              </span>
            </div>
            <div className="app-setting-row app-setting-action-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Default Pi thinking level</span>
                <span className="app-setting-description">
                  {defaultPiThinkingLevel
                    ? `New GUI-launched AI sessions use ${defaultPiThinkingLevelLabel} only when the final selected model supports it; otherwise Pivan skips the command and uses Pi default.`
                    : "Use Pi's configured default unless you choose a model-aware GUI-local default thinking level."}
                </span>
              </span>
              <span className="app-setting-actions">
                <span className="app-setting-value">{defaultPiThinkingLevelLabel}</span>
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => void openDefaultThinkingPicker()}
                  disabled={thinkingPickerLoading}
                >
                  {thinkingPickerLoading ? "Loading…" : "Choose"}
                </button>
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => dispatch(defaultPiThinkingLevelCleared())}
                  disabled={!defaultPiThinkingLevel}
                >
                  Use Pi default
                </button>
              </span>
            </div>
          </section>
          <PiConfigSettingsSection focusOnOpen={initialSection === "pi"} />
        </div>

        {modelPickerOpen ? (
          <ModelPickerModal
            title="Choose Default Pi Model"
            models={modelPickerModels}
            onSelectModel={(model) =>
              dispatch(defaultPiModelSet({ provider: model.provider, id: model.id }))
            }
            onClose={() => setModelPickerOpen(false)}
          />
        ) : null}

        {resetConfirmationOpen ? (
          <div
            className="modal-backdrop app-settings-confirmation-backdrop"
            onClick={() => {
              if (!workspaceActionBusy) setResetConfirmationOpen(false);
            }}
            role="presentation"
          >
            <div
              className="modal-card workspace-reset-confirmation"
              role="dialog"
              aria-modal="true"
              aria-labelledby="workspace-reset-title"
              aria-describedby="workspace-reset-description"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="dialog-eyebrow">Workspace reset</span>
              <h3 id="workspace-reset-title" className="modal-title">
                Reset workspace?
              </h3>
              <div id="workspace-reset-description" className="app-setting-description">
                <p>
                  Pivan will forget the remembered workspace selection
                  {workspaceRoot ? ` for ${workspaceRoot}` : ""}. Files in the workspace directory
                  will not be deleted, moved, or modified.
                </p>
                <p>
                  {activePiSessionCount > 0
                    ? `All ${activePiSessionCount} active GUI AI session${activePiSessionCount === 1 ? "" : "s"} will end. `
                    : "Any active workspace-bound runtime will stop. "}
                  Pivan will restart automatically, and startup setup will be required to connect,
                  clone, or create a workspace again.
                </p>
              </div>
              <div className="artifact-actions modal-actions">
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => setResetConfirmationOpen(false)}
                  disabled={workspaceActionBusy}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="secondary-button compact-button destructive-button"
                  onClick={() => void handleResetWorkspaceConfirmed()}
                  disabled={workspaceActionBusy}
                >
                  {workspaceActionBusy ? "Resetting…" : "Reset and restart"}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {thinkingPickerOpen ? (
          <ThinkingLevelPickerModal
            title="Choose Default Pi Thinking Level"
            levels={thinkingLevels}
            onSelectLevel={(level) => dispatch(defaultPiThinkingLevelSet(level))}
            onClose={() => setThinkingPickerOpen(false)}
          />
        ) : null}

        <div className="artifact-actions modal-actions">
          <button className="secondary-button compact-button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
