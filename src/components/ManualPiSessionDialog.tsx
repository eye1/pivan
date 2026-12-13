import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
  type PiSessionOverrides,
} from "../features/session-interaction/ui/PiSessionOverridesFieldset";

export function ManualPiSessionDialog({
  onCancel,
  onStart,
  title = "New AI Session",
  description = "Choose optional model and thinking settings for this session.",
  startLabel = "Start session",
  startingLabel = "Starting…",
  restoreFocusOnStart = false,
}: {
  onCancel: () => void;
  onStart: (overrides?: PiSessionOverrides) => void | Promise<void>;
  title?: string;
  description?: string;
  startLabel?: string;
  startingLabel?: string;
  restoreFocusOnStart?: boolean;
}) {
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const submitting = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef<"always" | "if-unclaimed" | "never">("always");
  useEffect(() => {
    const opener = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      const restore =
        restoreFocusRef.current === "always" ||
        (restoreFocusRef.current === "if-unclaimed" && document.activeElement === document.body);
      if (restore && opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  const cancel = () => {
    restoreFocusRef.current = "always";
    onCancel();
  };
  useModalEscapeClose(cancel, !pickerOpen);

  async function handleSubmit() {
    if (submitting.current) return;
    submitting.current = true;
    restoreFocusRef.current = restoreFocusOnStart ? "if-unclaimed" : "never";
    setStarting(true);
    setStartError(null);
    try {
      await onStart(overridesRef.current?.buildOverrides());
    } catch (error) {
      setStartError(error instanceof Error ? error.message : String(error));
      submitting.current = false;
      restoreFocusRef.current = "always";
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
