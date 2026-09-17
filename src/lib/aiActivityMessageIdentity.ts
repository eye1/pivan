import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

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
