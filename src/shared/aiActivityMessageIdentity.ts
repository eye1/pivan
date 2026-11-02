import type { PiRpcActivityEntry } from "./piActivity";

export function isIdentifiableActivityMessage(
  entry: PiRpcActivityEntry,
): entry is Extract<
  PiRpcActivityEntry,
  { type: "text" | "thinking" | "user-input" | "initial-prompt" | "compact" }
> {
  return (
    entry.type === "text" ||
    entry.type === "thinking" ||
    entry.type === "user-input" ||
    entry.type === "initial-prompt" ||
    entry.type === "compact"
  );
}

export interface AiActivityMessageTarget {
  itemId: string;
  category: "assistant" | "thinking";
}

/** Both surfaces use the ingestion identity, never text, timestamp or visible index. */
export function aiActivityMessageTarget(entry: PiRpcActivityEntry): AiActivityMessageTarget | null {
  if (entry.type !== "text" && entry.type !== "thinking" && entry.type !== "compact") return null;
  const type = entry.type === "compact" ? entry.originalType : entry.type;
  if (!entry.traceId || (type !== "text" && type !== "thinking")) return null;
  const category = type === "text" ? "assistant" : "thinking";
  return { itemId: `${category}:${entry.traceId}`, category };
}
