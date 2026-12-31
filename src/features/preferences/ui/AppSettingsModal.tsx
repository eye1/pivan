import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  showKanbanStartApprovalOptionsSet,
  aiSessionDefaultChanged,
  type AiSessionDefaultRole,
  workspaceErrorSet,
  restoreOpenSessionsSet,
} from "../../../store/slices/uiPrefsSlice";
import {
  selectRestoreOpenSessions,
  selectShowKanbanStartApprovalOptions,
  selectAiSessionDefaults,
  resolveRepairCleanupDefaults,
} from "../../../store/selectors/uiPrefsSelectors";
import { getPivanWorktreeRootInfo, resetWorkspaceAndRestart } from "../../../services/workspace";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import { ModelPickerModal } from "../../session-interaction/ui/PiModelPickerModal";
import { ThinkingLevelPickerModal } from "../../session-interaction/ui/ThinkingLevelPickerModal";
import { useModelChoices } from "../../session-interaction/hooks/useModelChoices";
import type { PivanWorktreeRootInfo } from "../../../types";
import { chooseDefaultThinking } from "../application/chooseDefaultThinking";
import { createWorkspaceReset } from "../application/resetWorkspaceSelection";

import { PiConfigSettingsSection } from "./PiConfigSettingsSection";
import { CleanupSettingsSection } from "./CleanupSettingsSection";
import { ClaudeCodeSubscriptionSection } from "./ClaudeCodeSubscriptionSection";
import { WorkspaceSourceAvailableSetting } from "./WorkspaceSourceAvailableSetting";
import { WebInspectorSettingsSection } from "./WebInspectorSettingsSection";
import {
  NeedsYouNotificationSetting,
  SpeakNotificationsSetting,
} from "./NeedsYouNotificationSetting";
import { DutySetting } from "./DutySetting";
import { AiSessionDefaultGroups } from "./AiSessionDefaultGroups";
import { formatPiModelLabel } from "../../../shared/piModel";

const aiSessionDefaultLabel = {
  planner: "Planner",
  implementation: "Implementation",
  epic: "Epic assistant",
  repairCleanup: "Repair & cleanup",
};

type DefaultsPicker = { role: AiSessionDefaultRole } & (
  { kind: "model" | "thinking-loading" } | { kind: "thinking"; levels: readonly string[] }
);

export function AppSettingsModal({
  onClose,
  initialSection = "general",
}: {
  onClose: () => void;
  initialSection?: "general" | "pi";
}) {
  const dispatch = useAppDispatch();
  const restoreOpenSessions = useAppSelector(selectRestoreOpenSessions);
  const showKanbanStartApprovalOptions = useAppSelector(selectShowKanbanStartApprovalOptions);
  const defaults = useAppSelector(selectAiSessionDefaults);
  const { planner, implementation, epic, repairCleanup } = defaults;
  const workspaceRoot = useAppSelector((s) => s.workspace.summary?.root ?? null);
  const activePiSessionCount = useAppSelector((s) => s.harness.piRpcSessionIds.length);
  const [workspaceActionBusy, setWorkspaceActionBusy] = useState(false);
  const [workspaceActionMessage, setWorkspaceActionMessage] = useState<string | null>(null);
  const [resetConfirmationOpen, setResetConfirmationOpen] = useState(false);
  const [confirmWorkspaceReset] = useState(() => createWorkspaceReset(resetWorkspaceAndRestart));
  const {
    models: modelPickerModels,
    loading: modelPickerLoading,
    cached: modelPickerCached,
    warning: modelChoiceWarning,
    refresh: refreshModelChoices,
    whenReady,
  } = useModelChoices();
  const [picker, setPicker] = useState<DefaultsPicker | null>(null);
  const pickerIntent = useRef(0);
  const pickerTrigger = useRef<HTMLButtonElement | null>(null);

  function closePicker() {
    pickerIntent.current += 1;
    setPicker(null);
    pickerTrigger.current?.focus();
    pickerTrigger.current = null;
  }

  useLayoutEffect(() => {
    if (pickerTrigger.current) closePicker();
    return () => {
      pickerIntent.current += 1;
    };
  }, [planner.model, implementation.model, epic.model, repairCleanup.model, whenReady]);
  const [worktreeRootInfo, setWorktreeRootInfo] = useState<PivanWorktreeRootInfo | null>(null);

  useModalEscapeClose(() => {
    if (picker) {
      closePicker();
    } else if (resetConfirmationOpen) {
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

  function handleResetWorkspaceConfirmed() {
    const result = confirmWorkspaceReset();
    if (!result) return;
    setWorkspaceActionBusy(true);
    setWorkspaceActionMessage(null);
    void result.then((outcome) => {
      setWorkspaceActionMessage(outcome.message);
      if (outcome.kind === "failed") {
        setResetConfirmationOpen(false);
        setWorkspaceActionBusy(false);
      }
    });
  }

  function openDefaultPicker(
    role: AiSessionDefaultRole,
    field: "model" | "thinking",
    trigger: HTMLButtonElement,
  ) {
    if (field === "thinking" && picker?.kind === "thinking-loading" && picker.role === role) return;
    const intent = ++pickerIntent.current;
    pickerTrigger.current = trigger;
    if (field === "model") {
      setPicker({ kind: "model", role });
      return;
    }
    const { model } =
      role === "repairCleanup" ? resolveRepairCleanupDefaults(defaults) : defaults[role];
    setPicker({ kind: "thinking-loading", role });
    void chooseDefaultThinking(
      { model, modelLabel: model ? formatPiModelLabel(model) : "Use Pi default" },
      modelPickerModels,
      {
        whenReady,
        isCurrent: () => intent === pickerIntent.current,
        settle: (outcome) => {
          if (outcome.kind === "open") {
            dispatch(workspaceErrorSet(null));
            setPicker({ kind: "thinking", role, levels: outcome.levels });
          } else {
            if (outcome.kind !== "aborted") dispatch(workspaceErrorSet(outcome.message));
            closePicker();
          }
        },
      },
    );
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
            <WorkspaceSourceAvailableSetting key={workspaceRoot} workspaceRoot={workspaceRoot} />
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

          <CleanupSettingsSection />
          <ClaudeCodeSubscriptionSection />

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-pi-title"
          >
            <h3 id="app-settings-pi-title" className="app-settings-section-title">
              AI sessions
            </h3>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Reopen AI sessions on launch</span>
                <span id="restore-open-sessions-description" className="app-setting-description">
                  Reopens the sessions that were open in this workspace when Pivan last closed.
                  Sessions that were running get one “Continue” message.
                </span>
              </span>
              <input
                type="checkbox"
                aria-label="Reopen AI sessions on launch"
                aria-describedby="restore-open-sessions-description"
                checked={restoreOpenSessions}
                onChange={(e) => dispatch(restoreOpenSessionsSet(e.target.checked))}
              />
            </label>
            <DutySetting />
            <NeedsYouNotificationSetting />
            <SpeakNotificationsSetting />
            <AiSessionDefaultGroups
              defaults={defaults}
              labels={aiSessionDefaultLabel}
              loadingRole={picker?.kind === "thinking-loading" ? picker.role : null}
              onChoose={openDefaultPicker}
              onClear={(role, field) => {
                if (picker) closePicker();
                dispatch(aiSessionDefaultChanged({ role, field, value: null }));
              }}
            />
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
                <span className="app-setting-label" id="kanban-start-approval-options-label">
                  Show approval options at task start
                </span>
                <span
                  className="app-setting-description"
                  id="kanban-start-approval-options-description"
                >
                  Saved task approvals still apply when these choices are hidden.
                </span>
              </span>
              <input
                type="checkbox"
                aria-labelledby="kanban-start-approval-options-label"
                aria-describedby="kanban-start-approval-options-description"
                checked={showKanbanStartApprovalOptions}
                onChange={(e) => dispatch(showKanbanStartApprovalOptionsSet(e.target.checked))}
              />
            </label>
          </section>
          <WebInspectorSettingsSection />
          <PiConfigSettingsSection focusOnOpen={initialSection === "pi"} />
        </div>

        {picker?.kind === "model" ? (
          <ModelPickerModal
            key={picker.role}
            title={`Choose ${aiSessionDefaultLabel[picker.role]} Model`}
            models={modelPickerModels}
            loading={modelPickerLoading}
            cached={modelPickerCached}
            warning={modelChoiceWarning}
            onRefresh={refreshModelChoices}
            onSelectModel={({ provider, id }) =>
              dispatch(
                aiSessionDefaultChanged({
                  role: picker.role,
                  field: "model",
                  value: { provider, id },
                }),
              )
            }
            onClose={closePicker}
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
                  onClick={handleResetWorkspaceConfirmed}
                  disabled={workspaceActionBusy}
                >
                  {workspaceActionBusy ? "Resetting…" : "Reset and restart"}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {picker?.kind === "thinking" ? (
          <ThinkingLevelPickerModal
            key={picker.role}
            title={`Choose ${aiSessionDefaultLabel[picker.role]} Thinking Level`}
            levels={picker.levels}
            onSelectLevel={(value) =>
              dispatch(aiSessionDefaultChanged({ role: picker.role, field: "thinking", value }))
            }
            onClose={closePicker}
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
