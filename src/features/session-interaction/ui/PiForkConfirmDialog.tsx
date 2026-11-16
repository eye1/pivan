import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import { forkConfirmationCopy, type ForkConfirmationKind } from "../domain/forkConfirmation";

/** Consent step shown before a task-related fork mutates anything. Cancel is the safe default. */
export function PiForkConfirmDialog({
  kind,
  onCancel,
  onConfirm,
}: {
  kind: ForkConfirmationKind;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const copy = forkConfirmationCopy(kind);
  useModalEscapeClose(onCancel);

  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
    const contain = (event: FocusEvent) => {
      if (event.target instanceof Node && !cardRef.current?.contains(event.target))
        cancelRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", contain);
    return () => document.removeEventListener("focusin", contain);
  }, []);

  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <section
        ref={cardRef}
        className="modal-card pi-fork-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
      >
        <h2 id={titleId} className="hero-title modal-title">
          {copy.title}
        </h2>
        <p id={bodyId} className="pi-select-description">
          {copy.body}
        </p>
        <div className="artifact-actions modal-actions">
          <button
            ref={cancelRef}
            type="button"
            className="secondary-button compact-button"
            onClick={onCancel}
          >
            Cancel
          </button>
          <button type="button" className="primary-button compact-button" onClick={onConfirm}>
            Fork anyway
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
