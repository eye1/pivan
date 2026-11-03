import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const DEFAULT_CLOSE_DELAY_MS = 1200;
const COPY_FEEDBACK_RESET_MS = 1600;
type CopyFeedbackState = "idle" | "copied" | "failed";

type CopyableStatusTooltipProps = {
  /** Short authored hint; never derived by clipping diagnostic text. */
  hint: string;
  /** Complete diagnostic text, also the exact appropriate clipboard payload. */
  tooltip: string;
  children: ReactElement;
  /** Opt-in direct activation; child must be a native button. Other consumers keep their primary action. */
  trigger?: "separate" | "child";
  content?: ReactNode;
  surfaceClassName?: string;
  copyLabel?: string;
  footerAction?: { label: string; onClick: () => void };
  closeDelayMs?: number;
};

/** Short native hint plus deliberately opened existing status details.
 * The default sibling Details button never intercepts repair, link or checkbox gestures.
 * Memory opts into direct activation of its native button instead.
 * Local disclosure mechanics only; diagnostics and consumer actions retain their owners.
 */
export function CopyableStatusTooltip({
  hint,
  tooltip,
  children,
  trigger = "separate",
  content,
  surfaceClassName,
  copyLabel = "Copy details",
  footerAction,
  closeDelayMs = DEFAULT_CLOSE_DELAY_MS,
}: CopyableStatusTooltipProps) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<CopyFeedbackState>("idle");
  const [position, setPosition] = useState({ left: 8, top: 8, maxHeight: 240 });
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const surfaceRef = useRef<HTMLSpanElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const mountedRef = useRef(true);
  const focusOpener = useCallback(() => {
    const opener =
      trigger === "child" ? wrapperRef.current?.querySelector("button") : toggleRef.current;
    opener?.focus();
  }, [trigger]);
  const hasDetails = Boolean(tooltip.trim());
  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);
  const dismiss = useCallback(() => {
    cancelClose();
    setOpen(false);
  }, [cancelClose]);
  const contains = (target: EventTarget | null) =>
    target instanceof Node &&
    (wrapperRef.current?.contains(target) || surfaceRef.current?.contains(target));
  const scheduleClose = () => {
    cancelClose();
    if (!contains(document.activeElement)) {
      closeTimerRef.current = setTimeout(dismiss, closeDelayMs);
    }
  };

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(440, window.innerWidth - 16);
      const above = rect.bottom + 200 > window.innerHeight && rect.top > window.innerHeight / 2;
      const available = Math.max(
        0,
        Math.min(
          window.innerHeight - 16,
          above ? rect.top - 14 : window.innerHeight - rect.bottom - 14,
        ),
      );
      const height = Math.min(surfaceRef.current?.offsetHeight ?? 0, available);
      setPosition({
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        top: Math.max(
          8,
          Math.min(
            above ? rect.top - height - 6 : rect.bottom + 6,
            window.innerHeight - height - 8,
          ),
        ),
        maxHeight: available,
      });
    };
    update();
    surfaceRef.current?.focus({ preventScroll: true });
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !wrapperRef.current?.contains(target) &&
        !surfaceRef.current?.contains(target)
      )
        dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (surfaceRef.current?.contains(document.activeElement)) focusOpener();
      dismiss();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, dismiss, focusOpener]);

  useEffect(() => {
    if (!hasDetails) dismiss();
  }, [hasDetails, dismiss]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelClose();
      if (feedbackTimerRef.current !== null) clearTimeout(feedbackTimerRef.current);
    };
  }, [cancelClose]);

  if (!isValidElement(children) || !tooltip.trim()) return children;
  const childProps = children.props as Record<string, unknown>;
  const triggerProps: Record<string, unknown> = { title: hint };
  if (childProps.type !== "button" && childProps.tabIndex === undefined) triggerProps.tabIndex = 0;
  const disclosureProps = {
    "aria-haspopup": "dialog" as const,
    "aria-expanded": open,
    "aria-controls": open ? id : undefined,
  };
  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(tooltip);
      if (!mountedRef.current) return;
      setFeedback("copied");
    } catch {
      if (!mountedRef.current) return;
      setFeedback("failed");
    }
    if (feedbackTimerRef.current !== null) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedback("idle"), COPY_FEEDBACK_RESET_MS);
  };
  const interaction = {
    onMouseEnter: cancelClose,
    onMouseLeave: scheduleClose,
    onFocus: cancelClose,
    onBlur: (event: React.FocusEvent) => {
      if (!contains(event.relatedTarget)) {
        cancelClose();
        closeTimerRef.current = setTimeout(dismiss, closeDelayMs);
      }
    },
  };
  return (
    <span
      className="status-copyable-details"
      ref={wrapperRef}
      {...interaction}
      onClick={
        trigger === "child"
          ? (event) => {
              // Portal actions bubble through React too; only the native child opens details.
              if (!event.currentTarget.contains(event.target as Node)) return;
              cancelClose();
              setOpen(!open);
            }
          : undefined
      }
    >
      {cloneElement(
        children,
        trigger === "child" ? { ...triggerProps, ...disclosureProps } : triggerProps,
      )}
      {trigger === "separate" && (
        <button
          type="button"
          ref={toggleRef}
          className="status-details-toggle"
          title="Open details"
          aria-label={`${hint} Details`}
          {...disclosureProps}
          onClick={() => {
            cancelClose();
            setOpen(!open);
          }}
        >
          ⓘ
        </button>
      )}
      {open &&
        createPortal(
          <span
            id={id}
            ref={surfaceRef}
            className={`status-details-surface${surfaceClassName ? ` ${surfaceClassName}` : ""}`}
            role="dialog"
            tabIndex={-1}
            aria-label="Status indicator details"
            style={{ left: position.left, top: position.top, maxHeight: position.maxHeight }}
            {...interaction}
          >
            <span className="status-details-text">
              {content ??
                tooltip.split("\n").map((line, index) => (
                  <span
                    className="status-details-line"
                    key={index}
                    aria-hidden={line ? undefined : true}
                  >
                    {line || "\u00a0"}
                  </span>
                ))}
            </span>
            <span className="status-details-footer">
              <button
                type="button"
                className="status-details-copy-btn"
                onClick={() => void handleCopy()}
              >
                {feedback === "copied"
                  ? "Copied"
                  : feedback === "failed"
                    ? "Copy failed"
                    : copyLabel}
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
              <button
                type="button"
                className="status-details-copy-btn"
                onClick={() => {
                  focusOpener();
                  dismiss();
                }}
              >
                Close
              </button>
            </span>
          </span>,
          document.body,
        )}
    </span>
  );
}
