import { useState } from "react";

type CopyResult = "pending" | "copied" | "failed";

export function ReplyCopyButton({
  label,
  text,
}: {
  label: "Copy message" | "Copy code";
  text: string;
}) {
  const [copy, setCopy] = useState<{ text: string; result: CopyResult }>();
  const pending = copy?.result === "pending";
  const result = copy?.text === text ? copy.result : undefined;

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
    <div className="pi-reply-copy">
      <button
        type="button"
        className="secondary-button compact-button"
        aria-disabled={pending || undefined}
        onClick={() => void copyText()}
      >
        {label}
      </button>
      <span role="status">
        {result === "copied" ? "Copied" : result === "failed" ? "Copy failed" : ""}
      </span>
    </div>
  );
}
