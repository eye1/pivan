import { useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  defaultKanbanQaSmokeGateSet,
  defaultKanbanReviewPrGateSet,
  defaultPiModelCleared,
  defaultPiModelSet,
  defaultPiThinkingLevelCleared,
  defaultPiThinkingLevelSet,
  hideDoneToggled,
  piHypaRuntimeCompressionEnabledSet,
  workspaceErrorSet,
} from "../store/slices/uiPrefsSlice";
import {
  selectDefaultKanbanQaSmokeGate,
  selectDefaultKanbanReviewPrGate,
  selectDefaultPiModel,
  selectDefaultPiModelLabel,
  selectDefaultPiThinkingLevel,
  selectDefaultPiThinkingLevelLabel,
  selectPiHypaRuntimeCompressionEnabled,
} from "../store/selectors/uiPrefsSelectors";
import { changeWorkspaceSelection } from "../store/thunks/workspaceThunks";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import { PiReadinessPanel } from "./PiReadinessPanel";
import { ModelPickerModal } from "./PiModelPickerModal";
import { ThinkingLevelPickerModal } from "./ThinkingLevelPickerModal";
import { piRpcGetAvailableModelsSnapshot, piRpcGetSettingsSnapshot } from "../services/piRpc";
import { uniqueThinkingLevels } from "../lib/defaultPiThinking";
import type { AvailableModel } from "../types/piRpc";

export function AppSettingsModal({ onClose }: { onClose: () => void }) {
  const dispatch = useAppDispatch();
  const hideDone = useAppSelector((s) => s.uiPrefs.hideDone);
  const defaultKanbanQaSmokeGate = useAppSelector(selectDefaultKanbanQaSmokeGate);
  const defaultKanbanReviewPrGate = useAppSelector(selectDefaultKanbanReviewPrGate);
  const defaultPiModel = useAppSelector(selectDefaultPiModel);
  const defaultPiModelLabel = useAppSelector(selectDefaultPiModelLabel);
  const defaultPiThinkingLevel = useAppSelector(selectDefaultPiThinkingLevel);
  const defaultPiThinkingLevelLabel = useAppSelector(selectDefaultPiThinkingLevelLabel);
  const piHypaRuntimeCompressionEnabled = useAppSelector(selectPiHypaRuntimeCompressionEnabled);
  const workspaceRoot = useAppSelector((s) => s.workspace.summary?.root ?? null);
  const [modelPickerModels, setModelPickerModels] = useState<AvailableModel[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelPickerLoading, setModelPickerLoading] = useState(false);
  const [thinkingLevels, setThinkingLevels] = useState<readonly string[]>([]);
  const [thinkingPickerOpen, setThinkingPickerOpen] = useState(false);
  const [thinkingPickerLoading, setThinkingPickerLoading] = useState(false);

  useModalEscapeClose(onClose);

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
      const snapshot = await piRpcGetSettingsSnapshot();
      setThinkingLevels(uniqueThinkingLevels(snapshot.settings?.thinkingLevels));
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      // Pi settings unavailable — still open the chooser with the safe fallback list.
      setThinkingLevels(uniqueThinkingLevels(undefined));
      const message = error instanceof Error ? error.message : String(error);
      dispatch(
        workspaceErrorSet(`Pi thinking levels unavailable; showing safe defaults. ${message}`),
      );
    } finally {
      setThinkingPickerLoading(false);
      setThinkingPickerOpen(true);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card app-settings-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
      >
        <div className="app-settings-scroll-body">
          <div className="dialog-hero app-settings-hero">
            <span className="dialog-eyebrow">RepoHub GUI</span>
            <h2 id="app-settings-title" className="hero-title modal-title">
              App Settings
            </h2>
            <p className="app-settings-intro">
              Restart-persistent RepoHub preferences and AI session readiness. Changes apply
              immediately.
            </p>
          </div>

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-sidebar-title"
          >
            <h3 id="app-settings-sidebar-title" className="app-settings-section-title">
              Tasks
            </h3>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Hide completed tasks</span>
                <span className="app-setting-description">
                  Keep completed tasks out of the sidebar task list by default.
                </span>
              </span>
              <input
                type="checkbox"
                checked={hideDone}
                onChange={() => dispatch(hideDoneToggled())}
              />
            </label>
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
                    ? `RepoHub remembers ${workspaceRoot} across restarts. Change it to pick a different km-repo-tasks folder.`
                    : "No workspace selected yet."}
                </span>
              </span>
              <span className="app-setting-actions">
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => {
                    void dispatch(changeWorkspaceSelection());
                    onClose();
                  }}
                  disabled={!workspaceRoot}
                >
                  Change workspace
                </button>
              </span>
            </div>
          </section>

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-pi-title"
          >
            <h3 id="app-settings-pi-title" className="app-settings-section-title">
              Pi sessions
            </h3>
            <div className="app-setting-row app-setting-action-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Default Pi model</span>
                <span className="app-setting-description">
                  {defaultPiModel
                    ? `New GUI-launched Pi sessions use ${defaultPiModelLabel} when available.`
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
                    ? `New GUI-launched Pi sessions use ${defaultPiThinkingLevelLabel} thinking when available.`
                    : "Use Pi's configured default unless you choose a GUI-local default thinking level."}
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
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Experimental Pi Hypa safe tools mode</span>
                <span className="app-setting-description">
                  Launch new GUI Pi sessions with {" npm:@hypabolic/pi-hypa@0.1.6"} attached in safe
                  replace mode. Hypa tools stay available while Pi's builtin shell/file tools are
                  replaced to avoid unsafe normal-shell rewrites of multiline commands. Applies only
                  to new sessions and does not edit Pi package settings or install global shims.
                </span>
              </span>
              <input
                type="checkbox"
                checked={piHypaRuntimeCompressionEnabled}
                onChange={(e) => dispatch(piHypaRuntimeCompressionEnabledSet(e.target.checked))}
              />
            </label>
          </section>

          <PiReadinessPanel />
        </div>

        {modelPickerOpen ? (
          <ModelPickerModal
            title="Choose Default Pi Model"
            models={modelPickerModels}
            onSelectModel={(model) => dispatch(defaultPiModelSet(model))}
            onClose={() => setModelPickerOpen(false)}
          />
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
