import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const OPEN_DELAY_MS = 1000;
const DEFAULT_CLOSE_DELAY_MS = 1200;
const COPY_FEEDBACK_RESET_MS = 1600;
type CopyFeedbackState = "idle" | "copied" | "failed";
const DismissStatusDetails = createContext<(() => void) | null>(null);

export function StatusDetailsAction({ onClick, ...props }: ComponentPropsWithoutRef<"button">) {
  const dismiss = useContext(DismissStatusDetails);
  return (
    <button
      {...props}
      type="button"
      onClick={(event) => {
        dismiss?.();
        onClick?.(event);
      }}
    />
  );
}

type CopyableStatusTooltipProps = {
  hint: string;
  tooltip: string;
  children: ReactElement;
  trigger?: "separate" | "child";
  content?: ReactNode;
  surfaceClassName?: string;
  copyLabel?: string;
  footerAction?: { label: string; onClick: () => void };
  closeDelayMs?: number;
  passive?: boolean;
};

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
  passive = false,
}: CopyableStatusTooltipProps) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<CopyFeedbackState>("idle");
  const [position, setPosition] = useState({ left: 8, top: 8, maxHeight: 240 });
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const surfaceRef = useRef<HTMLSpanElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const restoringFocusRef = useRef(false);
  const pointerWithinRef = useRef(false);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const mountedRef = useRef(true);
  const focusOpener = useCallback(() => {
    const opener =
      openerRef.current ??
      wrapperRef.current?.querySelector<HTMLElement>(
        "button, input:not(:disabled), a[href], [tabindex]",
      );
    restoringFocusRef.current = true;
    opener?.focus({ preventScroll: true });
    restoringFocusRef.current = false;
  }, []);
  const hasDetails = Boolean(tooltip.trim());
  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);
  const cancelOpen = useCallback(() => {
    if (openTimerRef.current !== null) clearTimeout(openTimerRef.current);
    openTimerRef.current = null;
  }, []);
  const dismiss = useCallback(() => {
    cancelOpen();
    cancelClose();
    setOpen(false);
  }, [cancelOpen, cancelClose]);
  const reveal = () => {
    cancelOpen();
    cancelClose();
    setOpen(true);
  };
  const contains = (target: EventTarget | null) =>
    target instanceof Node &&
    (wrapperRef.current?.contains(target) || surfaceRef.current?.contains(target));
  const scheduleClose = () => {
    cancelOpen();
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
      const width = surfaceRef.current?.offsetWidth || Math.min(440, window.innerWidth - 16);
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
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!hasDetails) return;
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
      if (event.key !== "Escape" || (!open && openTimerRef.current === null)) return;
      if (event.target instanceof Element && event.target.closest('[aria-modal="true"]')) return;
      event.stopPropagation();
      dismiss();
      if (surfaceRef.current?.contains(document.activeElement)) focusOpener();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [hasDetails, open, dismiss, focusOpener]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Losing details must cancel disclosure timers and close saved open state, not merely hide the surface.
    if (!hasDetails) dismiss();
  }, [hasDetails, dismiss]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelOpen();
      cancelClose();
      if (feedbackTimerRef.current !== null) clearTimeout(feedbackTimerRef.current);
    };
  }, [cancelOpen, cancelClose]);

  if (!isValidElement(children) || !tooltip.trim()) return children;
  const childProps = children.props as Record<string, unknown>;
  const triggerProps: Record<string, unknown> = {
    title: undefined,
    "aria-description": childProps["aria-description"] ?? tooltip,
  };
  if (children.type !== "button" && children.type !== "label" && childProps.tabIndex === undefined)
    triggerProps.tabIndex = 0;
  if (!childProps["aria-label"] && children.type !== "button" && children.type !== "label")
    triggerProps["aria-label"] = hint;
  const disclosureProps = passive
    ? { "aria-describedby": open ? id : undefined, "aria-description": open ? undefined : tooltip }
    : {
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
    onMouseEnter: () => {
      pointerWithinRef.current = true;
      cancelOpen();
      cancelClose();
    },
    onMouseLeave: (event: React.MouseEvent) => {
      if (!contains(event.relatedTarget)) {
        pointerWithinRef.current = false;
        scheduleClose();
      }
    },
    onFocus: () => {
      cancelOpen();
      cancelClose();
    },
    onBlur: (event: React.FocusEvent) => {
      if (!contains(event.relatedTarget) && !pointerWithinRef.current) {
        cancelOpen();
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
      onMouseEnter={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        pointerWithinRef.current = true;
        cancelClose();
        if (open || openTimerRef.current !== null) return;
        openTimerRef.current = setTimeout(reveal, OPEN_DELAY_MS);
      }}
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        openerRef.current = event.target;
        if (!restoringFocusRef.current) reveal();
      }}
      onClick={
        passive
          ? undefined
          : (event) => {
              if (!event.currentTarget.contains(event.target as Node)) return;
              const target = event.target as Element;
              if (
                trigger === "child" ||
                !target.closest("button, a, input, label, select, textarea")
              )
                reveal();
            }
      }
    >
      {cloneElement(children, { ...triggerProps, ...disclosureProps })}
      {open &&
        createPortal(
          <span
            id={id}
            ref={surfaceRef}
            className={`status-details-surface${surfaceClassName ? ` ${surfaceClassName}` : ""}`}
            role={passive ? "tooltip" : "dialog"}
            tabIndex={passive ? undefined : -1}
            aria-label={passive ? undefined : "Status indicator details"}
            style={{ left: position.left, top: position.top, maxHeight: position.maxHeight }}
            {...interaction}
          >
            <span className="status-details-text">
              <DismissStatusDetails value={dismiss}>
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
              </DismissStatusDetails>
            </span>
            {!passive && (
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
                    dismiss();
                    focusOpener();
                  }}
                >
                  Close
                </button>
              </span>
            )}
          </span>,
          document.body,
        )}
    </span>
  );
}
