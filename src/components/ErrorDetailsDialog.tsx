import { useEffect, useId, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";

export function ErrorDetailsDialog({
  message,
  title = "Error details",
  trigger,
  fallback,
  action,
  onClose,
}: {
  message: string;
  title?: string;
  trigger?: HTMLButtonElement;
  fallback?: RefObject<HTMLElement | null>;
  action?: { label: string; onClick: () => void };
  onClose: () => void;
}) {
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  useModalEscapeClose(onClose);

  useEffect(() => {
    const previousFocus = trigger ?? document.activeElement;
    const fallbackElement = fallback?.current;
    closeRef.current?.focus({ preventScroll: true });
    const containFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !cardRef.current?.contains(event.target))
        closeRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", containFocus);
    return () => {
      document.removeEventListener("focusin", containFocus);
      const target =
        previousFocus instanceof HTMLElement && previousFocus.isConnected
          ? previousFocus
          : fallbackElement;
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
          const last = actionRef.current ?? textRef.current;
          if (event.shiftKey && document.activeElement === closeRef.current) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            closeRef.current?.focus();
          }
        }}
      >
        <header className="error-details-header">
          <h2 id={titleId}>{title}</h2>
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
        {action ? (
          <div className="modal-actions">
            <button
              ref={actionRef}
              type="button"
              className="secondary-button"
              onClick={action.onClick}
            >
              {action.label}
            </button>
          </div>
        ) : null}
      </section>
    </div>,
    document.body,
  );
}
