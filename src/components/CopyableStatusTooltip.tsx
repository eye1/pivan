import {
  cloneElement,
  useCallback,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

const HOVER_OPEN_DELAY_MS = 1000;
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
  const openRef = useRef(false);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const wrapperRef = useRef<HTMLSpanElement | null>(null);

  const hasDetails = isValidElement(children) && Boolean(tooltip.trim());
  const childProps = children.props as Record<string, unknown>;
  const hasClickAction = childProps.onClick !== undefined;

  const cancelScheduledOpen = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  }, []);

  const cancelScheduledClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const reveal = useCallback(() => {
    cancelScheduledOpen();
    cancelScheduledClose();
    openRef.current = true;
    setOpen(true);
  }, [cancelScheduledOpen, cancelScheduledClose]);

  const dismiss = useCallback(() => {
    cancelScheduledOpen();
    cancelScheduledClose();
    openRef.current = false;
    setOpen(false);
  }, [cancelScheduledOpen, cancelScheduledClose]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    let hovered = false;
    let focused = wrapper.contains(document.activeElement);
    const isInside = (target: EventTarget | null) =>
      target instanceof Node && wrapper.contains(target);

    const scheduleClose = () => {
      cancelScheduledClose();
      if (!hovered && !focused && openRef.current) {
        closeTimerRef.current = window.setTimeout(dismiss, closeDelayMs);
      }
    };

    const handleMouseEnter = (event: MouseEvent) => {
      cancelScheduledClose();
      // Native capture receives entries for nested controls too. Internal travel
      // must neither restart a pending delay nor reopen an explicitly dismissed UI.
      if (isInside(event.relatedTarget)) return;
      hovered = true;
      if (!openRef.current && openTimerRef.current === null) {
        openTimerRef.current = window.setTimeout(reveal, HOVER_OPEN_DELAY_MS);
      }
    };
    const handleMouseLeave = (event: MouseEvent) => {
      if (isInside(event.relatedTarget)) return;
      hovered = false;
      cancelScheduledOpen();
      scheduleClose();
    };
    const handleFocusIn = () => {
      focused = true;
      reveal();
    };
    const handleFocusOut = (event: FocusEvent) => {
      if (isInside(event.relatedTarget)) return;
      focused = false;
      scheduleClose();
    };

    // Attach only to the cloned trigger, never the wrapper/footer. Consumers'
    // existing React click actions stay authoritative and are not intercepted.
    const trigger = wrapper.firstElementChild;
    if (!hasClickAction) trigger?.addEventListener("click", reveal);
    wrapper.addEventListener("mouseenter", handleMouseEnter, true);
    wrapper.addEventListener("mouseleave", handleMouseLeave, true);
    wrapper.addEventListener("focusin", handleFocusIn, true);
    wrapper.addEventListener("focusout", handleFocusOut, true);
    return () => {
      if (!hasClickAction) trigger?.removeEventListener("click", reveal);
      wrapper.removeEventListener("mouseenter", handleMouseEnter, true);
      wrapper.removeEventListener("mouseleave", handleMouseLeave, true);
      wrapper.removeEventListener("focusin", handleFocusIn, true);
      wrapper.removeEventListener("focusout", handleFocusOut, true);
      cancelScheduledOpen();
      cancelScheduledClose();
    };
  }, [
    closeDelayMs,
    hasDetails,
    hasClickAction,
    children.type,
    reveal,
    dismiss,
    cancelScheduledOpen,
    cancelScheduledClose,
  ]);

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
        if (event.key === "Escape") dismiss();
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
                  dismiss();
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
