import type {
  PiRpcActivityEntry,
  PiRpcActivityHydrateRef,
  PiRpcHydratableActivityEntry,
} from "../../../shared/piActivity";
import {
  restoreHydrateRefsFromDurableActivity,
  isHydratableActivityType,
} from "../../../shared/piRpcActivityLog";

type History = { sessionPath: string; entries: PiRpcActivityEntry[] };

function projectSavedActivity(
  compact: Extract<PiRpcActivityEntry, { type: "compact" }>,
  entry: PiRpcHydratableActivityEntry,
): PiRpcHydratableActivityEntry {
  if (
    compact.originalType === "initial-prompt" &&
    entry.type === "user-input" &&
    compact.initialPrompt
  )
    return { ...entry, ...compact.initialPrompt, type: "initial-prompt" };
  return entry;
}

export async function hydrateCompactActivity(
  input: { compactId: string; activityLog: PiRpcActivityEntry[]; sessionPath: string | null },
  ports: {
    loadHistory: (path: string) => Promise<History>;
    restoreReferences: (history: History) => void;
    isCurrent?: () => boolean;
    hydrate: (
      ref: PiRpcActivityHydrateRef,
      originalType: string,
    ) => Promise<{ sessionPath?: string; entry: PiRpcHydratableActivityEntry }>;
  },
): Promise<PiRpcHydratableActivityEntry> {
  const compact = input.activityLog.find(
    (entry) => entry.type === "compact" && entry.id === input.compactId,
  );
  if (!compact || compact.type !== "compact")
    throw new Error("Compact activity entry is unavailable.");
  if (!isHydratableActivityType(compact.originalType))
    throw new Error("Original output is unavailable for this activity type.");
  const assertCurrent = () => {
    if (ports.isCurrent && !ports.isCurrent())
      throw new Error("Original output request is no longer current.");
  };
  assertCurrent();
  let ref = compact.hydrateRef;
  if (!ref && input.sessionPath) {
    const history = await ports.loadHistory(input.sessionPath);
    assertCurrent();
    if (history.sessionPath !== input.sessionPath)
      throw new Error("Saved history did not match the requested AI session.");
    if (
      history.entries.some(
        (entry) =>
          "hydrateRef" in entry &&
          entry.hydrateRef &&
          entry.hydrateRef.sessionPath !== input.sessionPath,
      )
    )
      throw new Error("Saved history contained a foreign original reference.");
    if (compact.toolUseId) {
      const candidates = history.entries.filter(
        (entry) =>
          (entry.type === "tool-result" &&
            compact.originalType === "tool-result" &&
            entry.toolUseId === compact.toolUseId) ||
          (entry.type === "tool-use" &&
            compact.originalType === "tool-use" &&
            entry.id === compact.toolUseId) ||
          (entry.type === "compact" &&
            entry.originalType === compact.originalType &&
            entry.toolUseId === compact.toolUseId),
      );
      if (candidates.length > 1)
        throw new Error("Saved history contained ambiguous tool identity; original unavailable.");
    }
    const restored = restoreHydrateRefsFromDurableActivity(input.activityLog, history.entries);
    ports.restoreReferences(history);
    const entry = restored.find((item) => item.type === "compact" && item.id === input.compactId);
    ref = entry?.type === "compact" ? entry.hydrateRef : undefined;
  }
  if (!ref)
    throw new Error("No durable AI session reference was available for this compact entry.");
  assertCurrent();
  if (input.sessionPath && ref.sessionPath !== input.sessionPath)
    throw new Error("Original output reference belongs to a different AI session.");
  if (compact.toolUseId && ref.toolUseId && compact.toolUseId !== ref.toolUseId)
    throw new Error("Original output reference did not match this tool.");
  const savedType = compact.originalType === "initial-prompt" ? "user-input" : compact.originalType;
  const { entry, sessionPath } = await ports.hydrate(ref, savedType);
  assertCurrent();
  if (
    (sessionPath !== undefined && sessionPath !== ref.sessionPath) ||
    entry.type !== savedType ||
    ((entry.type === "user-input" || entry.type === "initial-prompt") &&
      entry.hydrateRef &&
      (entry.hydrateRef.sessionPath !== ref.sessionPath ||
        (ref.messageId && entry.hydrateRef.messageId !== ref.messageId) ||
        (ref.lineNumber !== undefined && entry.hydrateRef.lineNumber !== ref.lineNumber))) ||
    ((entry.type === "user-input" || entry.type === "initial-prompt") &&
      compact.operatorKey &&
      entry.operatorKey !== compact.operatorKey) ||
    (entry.type === "tool-result" && compact.toolUseId && entry.toolUseId !== compact.toolUseId) ||
    (entry.type === "tool-use" && compact.toolUseId && entry.id !== compact.toolUseId)
  )
    throw new Error("Saved original did not match this activity entry.");
  return projectSavedActivity(compact, entry);
}
