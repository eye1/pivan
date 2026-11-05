import { useEffect, useId, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";

export function ErrorDetailsDialog({
  message,
  trigger,
  fallback,
  onClose,
}: {
  message: string;
  trigger: HTMLButtonElement;
  fallback: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  useModalEscapeClose(onClose);

  useEffect(() => {
    const fallbackElement = fallback.current;
    closeRef.current?.focus({ preventScroll: true });
    const containFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !cardRef.current?.contains(event.target))
        closeRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", containFocus);
    return () => {
      document.removeEventListener("focusin", containFocus);
      const target = trigger.isConnected ? trigger : fallbackElement;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [trigger, fallback]);

  return createPortal(
    <div className="modal-backdrop error-details-backdrop" role="presentation">
      <section
        ref={cardRef}
        className="modal-card error-details-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          if (event.shiftKey && document.activeElement === closeRef.current) {
            event.preventDefault();
            textRef.current?.focus();
          } else if (!event.shiftKey && document.activeElement === textRef.current) {
            event.preventDefault();
            closeRef.current?.focus();
          }
        }}
      >
        <header className="error-details-header">
          <h2 id={titleId}>Error details</h2>
          <button ref={closeRef} type="button" className="secondary-button" onClick={onClose}>
            Close
          </button>
        </header>
        <div
          ref={textRef}
          className="error-details-text"
          role="region"
          aria-label="Full error message"
          tabIndex={0}
        >
          {message}
        </div>
      </section>
    </div>,
    document.body,
  );
}
