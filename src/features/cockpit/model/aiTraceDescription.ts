import type { AiActivityBrowserItem } from "../domain/aiActivityBrowser";

export function describeAiTraceSelection(
  item: AiActivityBrowserItem | null,
  streaming: boolean,
  latest: boolean,
): string {
  if (!item)
    return "Assistant, thinking, tool-call, or operator activity appears here when enabled and captured.";
  if (streaming) return "Live preview from the current Pi response.";
  if (item.kind === "tool")
    return `Browsing ${item.name} tool-call activity from the live AI session.`;
  if (item.diagnostic) return "Connection diagnostic";
  if (item.category === "operator") {
    if (item.isCompacted) return "Retained compact summary of a captured operator message.";
    return latest
      ? "Newest captured operator message from the live AI session."
      : "Browsing a prior captured operator message from the live AI session.";
  }
  if (!latest) return `Browsing prior ${item.label.toLowerCase()} output from the live AI session.`;
  return item.category === "assistant"
    ? "Newest completed assistant output from the live AI session."
    : "Newest completed thinking output from the live AI session.";
}
