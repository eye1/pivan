import { useMemo, useRef, useState } from "react";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import type { NewPiSessionMode } from "../lib/newPiSessionModes";
import type { EpicSummary, WorkspaceSummary } from "../types";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverrides,
  type PiSessionOverridesFieldsetHandle,
} from "./PiSessionOverridesFieldset";

export type NewPiSessionModeDialogStart = {
  mode: NewPiSessionMode;
  overrides?: PiSessionOverrides;
  epic?: EpicSummary;
};

const MODE_LABELS: Record<NewPiSessionMode, string> = {
  plain: "Plain session",
  resume: "Resume existing session",
  "epic-assistant": "Epic assistant",
};

export function NewPiSessionModeDialog({
  workspace,
  selectedEpicId,
  onCancel,
  onStart,
}: {
  workspace: WorkspaceSummary | null;
  selectedEpicId?: string | null;
  onCancel: () => void;
  onStart: (request: NewPiSessionModeDialogStart) => void;
}) {
  const epics = useMemo(() => workspace?.epics ?? [], [workspace?.epics]);
  const initialEpicId = useMemo(
    () =>
      selectedEpicId && epics.some((epic) => epic.id === selectedEpicId) ? selectedEpicId : "",
    [epics, selectedEpicId],
  );
  const [mode, setMode] = useState<NewPiSessionMode>("plain");
  const [epicId, setEpicId] = useState(initialEpicId);
  const [starting, setStarting] = useState(false);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);

  useModalEscapeClose(onCancel);

  const selectedEpic = epics.find((epic) => epic.id === epicId) ?? null;
  const epicRequiredError =
    mode === "epic-assistant" && !selectedEpic
      ? "Choose an existing epic to start an epic assistant."
      : null;
  const canStart = !starting && !epicRequiredError;

  function chooseMode(nextMode: NewPiSessionMode) {
    setMode(nextMode);
  }

  function handleSubmit() {
    if (!canStart) return;
    setStarting(true);
    onStart({
      mode,
      overrides: overridesRef.current?.buildOverrides(),
      epic: mode === "epic-assistant" ? (selectedEpic ?? undefined) : undefined,
    });
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal-card new-pi-session-mode-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="New Pi Session"
      >
        <h2>New Pi Session</h2>
        <p className="modal-help-text">
          Choose how this manual Pi session should start. Optional model and thinking overrides
          apply to every mode before any resume picker or initial prompt.
        </p>

        <fieldset className="new-pi-session-mode-fieldset">
          <legend>Session mode</legend>
          <label className="new-pi-session-mode-option">
            <input
              type="radio"
              name="new-pi-session-mode"
              value="plain"
              checked={mode === "plain"}
              onChange={() => chooseMode("plain")}
              disabled={starting}
            />
            <span>
              <strong>{MODE_LABELS.plain}</strong>
              <small>Start a normal manual Pi tab with no injected prompt.</small>
            </span>
          </label>
          <label className="new-pi-session-mode-option">
            <input
              type="radio"
              name="new-pi-session-mode"
              value="resume"
              checked={mode === "resume"}
              onChange={() => chooseMode("resume")}
              disabled={starting}
            />
            <span>
              <strong>{MODE_LABELS.resume}</strong>
              <small>
                Start clean, reveal Cockpit Session, and open the existing /resume picker.
              </small>
            </span>
          </label>
          <label className="new-pi-session-mode-option">
            <input
              type="radio"
              name="new-pi-session-mode"
              value="epic-assistant"
              checked={mode === "epic-assistant"}
              onChange={() => chooseMode("epic-assistant")}
              disabled={starting}
            />
            <span>
              <strong>{MODE_LABELS["epic-assistant"]}</strong>
              <small>Start a named long-lived assistant focused on one existing epic.</small>
            </span>
          </label>
        </fieldset>

        {mode === "epic-assistant" ? (
          <label className="modal-label">
            Epic
            <select
              className="modal-input"
              value={epicId}
              onChange={(event) => setEpicId(event.target.value)}
              disabled={starting || epics.length === 0}
            >
              <option value="">Choose an epic…</option>
              {epics.map((epic) => (
                <option key={epic.path} value={epic.id}>
                  {epic.id} — {epic.slug}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <PiSessionOverridesFieldset
          ref={overridesRef}
          disabled={starting}
          legend="Optional Pi session overrides"
          modelPickerTitle="Choose session model"
          thinkingPickerTitle="Choose session thinking"
          className="manual-pi-session-overrides"
        />
        <p className="modal-help-text manual-pi-session-overrides-help">
          No override is selected by default; App Settings defaults still apply when unset.
        </p>

        {epicRequiredError ? (
          <p className="modal-error" role="alert">
            {epicRequiredError}
          </p>
        ) : null}

        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onCancel} disabled={starting}>
            Cancel
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={handleSubmit}
            disabled={!canStart}
          >
            {starting ? "Starting…" : `Start ${MODE_LABELS[mode].toLowerCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}
