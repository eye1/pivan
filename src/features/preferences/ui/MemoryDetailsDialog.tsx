import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";

/** Presentation only: the parent indicator retains its one collector and derived values. */
export function MemoryDetailsDialog({
  children,
  id,
  copyText,
  opener,
  onClose,
}: {
  children: ReactNode;
  id: string;
  copyText: string;
  opener: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(false);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [feedback, setFeedback] = useState<"idle" | "copied" | "failed">("idle");
  useModalEscapeClose(onClose);

  useEffect(() => {
    mountedRef.current = true;
    const trigger = opener.current;
    closeRef.current?.focus({ preventScroll: true });
    const containFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !cardRef.current?.contains(event.target))
        closeRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", containFocus);
    return () => {
      mountedRef.current = false;
      document.removeEventListener("focusin", containFocus);
      if (feedbackTimer.current !== null) clearTimeout(feedbackTimer.current);
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [opener]);

  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(copyText);
      if (!mountedRef.current) return;
      setFeedback("copied");
    } catch {
      if (!mountedRef.current) return;
      setFeedback("failed");
    }
    if (feedbackTimer.current !== null) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setFeedback("idle"), 1600);
  };

  return createPortal(
    <div
      className="modal-backdrop memory-details-backdrop"
      role="presentation"
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="modal-card memory-details-dialog"
        id={id}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={cardRef}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const targets = [...(cardRef.current?.querySelectorAll<HTMLElement>("*") ?? [])].filter(
            (target) => target.matches('button:not(:disabled), [tabindex="0"]'),
          );
          if (!targets?.length) return;
          const first = targets[0];
          const last = targets[targets.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <header className="memory-details-header">
          <div>
            <p className="memory-details-eyebrow">App diagnostics</p>
            <h2 id={titleId}>Memory details</h2>
          </div>
          <button
            type="button"
            className="modal-close"
            aria-label="Close memory details"
            ref={closeRef}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div
          className="memory-details-body"
          role="region"
          aria-label="Memory footprint and history"
          tabIndex={0}
        >
          {children}
        </div>
        <footer className="memory-details-footer">
          <span role="status">
            {feedback === "copied"
              ? "Values copied"
              : feedback === "failed"
                ? "Unable to copy values"
                : ""}
          </span>
          <button type="button" onClick={() => void copy()}>
            {feedback === "copied"
              ? "Copied"
              : feedback === "failed"
                ? "Copy failed"
                : "Copy values"}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
