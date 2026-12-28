import type { PiRpcActivityEntry } from "./piActivity";

export function rawToolUseId(
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" | "compact" }>,
  fallback?: string,
): string | null {
  if (entry.type === "tool-result") return entry.toolUseId || fallback || null;
  const original = entry.hydratedEntry;
  const originalId =
    original?.type !== entry.originalType
      ? undefined
      : original?.type === "tool-result"
        ? original.toolUseId
        : original?.type === "tool-use"
          ? original.id
          : undefined;
  return (entry.toolUseId ?? originalId ?? entry.hydrateRef?.toolUseId) || fallback || null;
}

export function toolKeyFromCompact(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
): string {
  return entry.toolUseId ?? entry.id.replace(/^tool-(use|result):/, "");
}
