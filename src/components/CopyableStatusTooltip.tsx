import {
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

const DEFAULT_CLOSE_DELAY_MS = 1200;
const COPY_FEEDBACK_RESET_MS = 1600;

type CopyFeedbackState = "idle" | "copied" | "failed";

type CopyableStatusTooltipProps = {
  /** Raw multiline diagnostic string shown in the details surface and written to the clipboard. */
  tooltip: string;
  /** The single status-indicator trigger element; its native `title` is replaced by the details surface. */
  children: ReactElement;
  /** Optional visual presentation; tooltip remains the exact clipboard text. */
  content?: ReactNode;
  surfaceClassName?: string;
  copyLabel?: string;
  /** Optional action outside the diagnostic scroll region; activation dismisses the surface. */
  footerAction?: { label: string; onClick: () => void };
  closeDelayMs?: number;
};

/**
 * Shared hover/focus details surface for Editor toolbar status indicators.
 *
 * Keeps the wrapped trigger's label, ARIA attributes, and click handlers intact while
 * replacing its native tooltip with an interactive surface that can copy the exact
 * raw diagnostic text. The surface stays open while the pointer or focus is anywhere
 * inside the wrapper and closes after a grace period once both trigger and surface
 * are left. Hover/focus transitions are tracked with capture-phase listeners on the
 * wrapper so moving between the trigger and the surface never flickers.
 */
export function CopyableStatusTooltip({
  tooltip,
  children,
  content,
  surfaceClassName,
  copyLabel = "Copy details",
  footerAction,
  closeDelayMs = DEFAULT_CLOSE_DELAY_MS,
}: CopyableStatusTooltipProps) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<CopyFeedbackState>("idle");
  const closeTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const wrapperRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    const cancelScheduledClose = () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };

    const reveal = () => {
      cancelScheduledClose();
      setOpen(true);
    };

    const scheduleClose = () => {
      cancelScheduledClose();
      closeTimerRef.current = window.setTimeout(() => setOpen(false), closeDelayMs);
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (!wrapper.contains(event.relatedTarget as Node | null)) scheduleClose();
    };

    // Capture-phase listeners also receive the non-bubbling mouseenter/mouseleave
    // events dispatched at the trigger or the details surface.
    wrapper.addEventListener("mouseenter", reveal, true);
    wrapper.addEventListener("mouseleave", scheduleClose, true);
    wrapper.addEventListener("focusin", reveal, true);
    wrapper.addEventListener("focusout", handleFocusOut, true);
    return () => {
      wrapper.removeEventListener("mouseenter", reveal, true);
      wrapper.removeEventListener("mouseleave", scheduleClose, true);
      wrapper.removeEventListener("focusin", reveal, true);
      wrapper.removeEventListener("focusout", handleFocusOut, true);
      cancelScheduledClose();
    };
  }, [closeDelayMs]);

  useEffect(
    () => () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    },
    [],
  );

  // Empty diagnostics keep the plain trigger (and its native title) unchanged.
  // Hooks above must run unconditionally; this early return skips only rendering.
  if (!isValidElement(children) || !tooltip.trim()) return children;

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(tooltip);
      setFeedback("copied");
    } catch {
      setFeedback("failed");
    }
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => setFeedback("idle"), COPY_FEEDBACK_RESET_MS);
  };

  const childProps = children.props as Record<string, unknown>;
  const isButtonTrigger = childProps.type === "button";
  const triggerProps: Record<string, unknown> = { title: undefined };
  if (!isButtonTrigger && childProps.tabIndex === undefined) triggerProps.tabIndex = 0;
  if (childProps["aria-haspopup"] === undefined) triggerProps["aria-haspopup"] = "dialog";
  if (childProps["aria-expanded"] === undefined) triggerProps["aria-expanded"] = open;

  return (
    <span
      className="status-copyable-details"
      ref={wrapperRef}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      {cloneElement(children, triggerProps)}
      {open && (
        <span
          className={`status-details-surface${surfaceClassName ? ` ${surfaceClassName}` : ""}`}
          role="dialog"
          aria-label="Status indicator details"
        >
          <span className="status-details-text">
            {content ??
              tooltip.split("\n").map((line, index) =>
                line ? (
                  <span className="status-details-line" key={index}>
                    {line}
                  </span>
                ) : (
                  <span className="status-details-line" key={index} aria-hidden="true">
                    &nbsp;
                  </span>
                ),
              )}
          </span>
          <span className="status-details-footer">
            <button
              type="button"
              className="status-details-copy-btn"
              onClick={() => void handleCopy()}
            >
              {feedback === "copied" ? "Copied" : feedback === "failed" ? "Copy failed" : copyLabel}
            </button>
            {footerAction && (
              <button
                type="button"
                className="status-details-action-btn"
                onClick={() => {
                  setOpen(false);
                  footerAction.onClick();
                }}
              >
                {footerAction.label}
              </button>
            )}
          </span>
        </span>
      )}
    </span>
  );
}
