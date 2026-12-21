import { useEffect, useState } from "react";

type CopyResult = "pending" | "copied" | "failed";

export function ReplyCopyButton({
  label,
  text,
}: {
  label: "Copy message" | "Copy code" | "Copy transcript path";
  text: string;
}) {
  const [copy, setCopy] = useState<{ text: string; result: CopyResult }>();
  const pending = copy?.result === "pending";
  const result = copy?.text === text ? copy.result : undefined;
  const showLabel = label === "Copy transcript path";

  useEffect(() => {
    if (copy?.result !== "copied") return;
    const timeout = window.setTimeout(() => setCopy(undefined), 1500);
    return () => window.clearTimeout(timeout);
  }, [copy]);

  async function copyText() {
    if (pending) return;
    setCopy({ text, result: "pending" });
    try {
      await navigator.clipboard.writeText(text);
      setCopy({ text, result: "copied" });
    } catch {
      setCopy({ text, result: "failed" });
    }
  }

  return (
    <span className="pi-reply-copy">
      <button
        type="button"
        className={`${showLabel ? "markdown-link-button pi-reply-copy-text-button" : "icon-button"} pi-reply-copy-button${result === "copied" ? " is-copied" : ""}`}
        title={label}
        aria-label={label}
        aria-disabled={pending || undefined}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void copyText();
        }}
      >
        {showLabel && label}
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {result === "copied" ? (
            <path d="m3 8 3 3 7-7" />
          ) : (
            <>
              <rect x="5.5" y="5.5" width="8" height="8" rx="1" />
              <path d="M10.5 2.5h-7a1 1 0 0 0-1 1v7" />
            </>
          )}
        </svg>
      </button>
      <span
        role="status"
        className={`pi-reply-copy-status${result === "failed" ? " is-error" : ""}`}
      >
        {result === "copied" ? "Copied" : result === "failed" ? "Copy failed" : ""}
      </span>
    </span>
  );
}
