import { useLayoutEffect, useRef, useState } from "react";

export type ErrorDetailsRequest = (message: string, trigger: HTMLButtonElement) => void;

/** Presentation measurement only; the complete diagnostic remains owned by its source. */
export function ErrorMessagePreview({
  message,
  className,
  onViewDetails,
}: {
  message: string;
  className: string;
  onViewDetails: ErrorDetailsRequest;
}) {
  const messageRef = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const element = messageRef.current;
    if (!element) return;
    const measure = () => setOverflowing(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [message]);

  return (
    <div className="error-message-preview">
      <span ref={messageRef} className={`${className} error-message-clamped`}>
        {message}
      </span>
      {/* Reserve the action's width even when absent so disclosure cannot cause reflow loops. */}
      <span className="error-details-action">
        {overflowing && (
          <button type="button" onClick={(event) => onViewDetails(message, event.currentTarget)}>
            View details
          </button>
        )}
      </span>
    </div>
  );
}
