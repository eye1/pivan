import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import type { DefaultPiModel } from "../shared/piModel";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
  type PiSessionOverrides,
} from "../features/session-interaction/ui/PiSessionOverridesFieldset";

export function ManualPiSessionDialog({
  onCancel,
  onStart,
  defaults,
  title = "New AI Session",
  description = "Choose optional model and thinking settings for this session.",
  startLabel = "Start session",
  startingLabel = "Starting…",
}: {
  onCancel: () => void;
  onStart: (overrides?: PiSessionOverrides) => void | Promise<void>;
  defaults?: { model: DefaultPiModel | null; thinking: string | null };
  title?: string;
  description?: string;
  startLabel?: string;
  startingLabel?: string;
}) {
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const submitting = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(true);
  useEffect(() => {
    const opener = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      if (restoreFocusRef.current && opener instanceof HTMLElement && opener.isConnected)
        opener.focus();
    };
  }, []);
  const cancel = () => {
    restoreFocusRef.current = true;
    onCancel();
  };
  useModalEscapeClose(cancel, !pickerOpen);

  async function handleSubmit() {
    if (submitting.current) return;
    submitting.current = true;
    restoreFocusRef.current = false;
    setStarting(true);
    setStartError(null);
    try {
      await onStart(overridesRef.current?.buildOverrides());
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
      submitting.current = false;
      restoreFocusRef.current = true;
      setStarting(false);
    }
  }

  return createPortal(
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
          onPickerOpenChange={setPickerOpen}
          disabled={starting}
          defaultModel={defaults?.model}
          defaultThinking={defaults?.thinking}
          legend="Optional AI session overrides"
          modelPickerTitle="Choose session model"
          thinkingPickerTitle="Choose session thinking"
          className="manual-pi-session-overrides"
        />
        {startError ? (
          <div className="modal-error" role="alert">
            {startError}
          </div>
        ) : null}

        <div className="modal-actions">
          <button ref={cancelRef} type="button" className="secondary-button" onClick={cancel}>
            Cancel
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => void handleSubmit()}
            disabled={starting}
          >
            {starting ? startingLabel : startLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
