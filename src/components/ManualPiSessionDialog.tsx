import { useRef, useState } from "react";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
  type PiSessionOverrides,
} from "./PiSessionOverridesFieldset";

export function ManualPiSessionDialog({
  onCancel,
  onStart,
  title = "New Pi Session",
  description = "Choose optional model and thinking overrides for this session. Leave either field unset to use your App Settings default or Pi's own default.",
  overridesHelp = "Overrides apply only to this session before your first prompt. No override is selected by default; App Settings defaults still apply when unset.",
  startLabel = "Start session",
  startingLabel = "Starting…",
}: {
  onCancel: () => void;
  onStart: (overrides?: PiSessionOverrides) => void;
  title?: string;
  description?: string;
  overridesHelp?: string;
  startLabel?: string;
  startingLabel?: string;
}) {
  const [starting, setStarting] = useState(false);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);

  useModalEscapeClose(onCancel);

  function handleSubmit() {
    if (starting) return;
    setStarting(true);
    onStart(overridesRef.current?.buildOverrides());
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal-card manual-pi-session-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <h2>{title}</h2>
        <p className="modal-help-text">{description}</p>

        <PiSessionOverridesFieldset
          ref={overridesRef}
          disabled={starting}
          legend="Optional Pi session overrides"
          modelPickerTitle="Choose session model"
          thinkingPickerTitle="Choose session thinking"
          className="manual-pi-session-overrides"
        />
        <p className="modal-help-text manual-pi-session-overrides-help">{overridesHelp}</p>

        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onCancel} disabled={starting}>
            Cancel
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={handleSubmit}
            disabled={starting}
          >
            {starting ? startingLabel : startLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
