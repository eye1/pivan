import { trimAndCompactActivity } from "../../../shared/piRpcActivityLog";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";

type AssistantEntry = Extract<PiRpcActivityEntry, { type: "text" | "thinking" | "compact" }>;
interface FinalMessage {
  text?: string;
  thinking?: string;
  messageId?: string;
  appendIfMissing?: boolean;
}

function assistantEntry(entry: PiRpcActivityEntry): entry is AssistantEntry {
  return (
    entry.type === "text" ||
    entry.type === "thinking" ||
    (entry.type === "compact" &&
      (entry.originalType === "text" || entry.originalType === "thinking"))
  );
}

function originalType(entry: PiRpcActivityEntry): string {
  return entry.type === "compact" ? entry.originalType : entry.type;
}

function userBoundary(entry: PiRpcActivityEntry): boolean {
  return ["user-input", "initial-prompt", "question"].includes(originalType(entry));
}

function executionBoundary(entry: PiRpcActivityEntry): boolean {
  return userBoundary(entry) || ["tool-use", "tool-result"].includes(originalType(entry));
}

export function isFinalizedAssistantEntry(entry: AssistantEntry): boolean {
  return entry.assistantMessage?.finalized ?? Boolean(entry.hydrateRef || entry.type === "compact");
}

function messageId(entry: AssistantEntry): string | undefined {
  return (
    entry.assistantMessage?.messageId ??
    entry.hydrateRef?.messageId ??
    (entry.type === "compact" ? entry.hydratedEntry?.hydrateRef?.messageId : undefined)
  );
}

function hasFinalizedContent(
  log: PiRpcActivityEntry[],
  type: "thinking" | "text",
  content: string,
  finalId: string | undefined,
  hasCurrentEntries: boolean,
): boolean {
  for (let i = log.length - 1; i >= 0; i--) {
    const entry = log[i];
    if (userBoundary(entry)) break;
    if (!assistantEntry(entry) || originalType(entry) !== type || !isFinalizedAssistantEntry(entry))
      continue;
    if (finalId) {
      if (messageId(entry) === finalId) return true;
    } else if (!hasCurrentEntries) {
      const intervening = log.slice(i + 1);
      return (
        !messageId(entry) &&
        entry.type === type &&
        entry.delta === content &&
        !intervening.some(
          (item) =>
            executionBoundary(item) ||
            (assistantEntry(item) &&
              (!isFinalizedAssistantEntry(item) ||
                originalType(item) === type ||
                Boolean(messageId(item)))),
        )
      );
    }
  }
  return false;
}

export function finalizeAssistantMessage(
  log: PiRpcActivityEntry[],
  message: FinalMessage,
  now: number,
): PiRpcActivityEntry[] {
  const current = new Set<number>();
  for (let i = log.length - 1; i >= 0; i--) {
    const entry = log[i];
    if (executionBoundary(entry)) break;
    if (!assistantEntry(entry)) continue;
    if (isFinalizedAssistantEntry(entry)) break;
    current.add(i);
  }

  if (current.size > 0 && message.messageId) {
    for (let i = log.length - 1; i >= 0; i--) {
      const entry = log[i];
      if (userBoundary(entry)) break;
      if (
        assistantEntry(entry) &&
        isFinalizedAssistantEntry(entry) &&
        messageId(entry) === message.messageId
      )
        return log;
    }
  }

  const replacements = new Map<number, PiRpcActivityEntry>();
  const removed = new Set<number>();
  const appended: PiRpcActivityEntry[] = [];
  for (const type of ["thinking", "text"] as const) {
    const content = message[type];
    const indices = [...current].filter((i) => originalType(log[i]) === type).sort((a, b) => a - b);
    if (
      content === undefined ||
      hasFinalizedContent(log, type, content, message.messageId, current.size > 0)
    )
      continue;
    if (content === "") {
      indices.forEach((i) => removed.add(i));
      continue;
    }
    const first = indices[0];
    const original = first === undefined ? undefined : log[first];
    const hydrateRef =
      original?.type === type && original.delta === content && indices.length === 1
        ? original.hydrateRef
        : undefined;
    const entry: PiRpcActivityEntry = {
      ...(hydrateRef ? { hydrateRef } : {}),
      ...(original && assistantEntry(original) && original.traceId
        ? { traceId: original.traceId }
        : {}),
      type,
      delta: content,
      ts: first === undefined ? now : log[first].ts,
      assistantMessage: {
        finalized: true,
        ...(message.messageId ? { messageId: message.messageId } : {}),
      },
      ...(type === "thinking" ? { complete: true } : {}),
    };
    if (first !== undefined) {
      replacements.set(first, entry);
      indices.slice(1).forEach((i) => removed.add(i));
    } else if (message.appendIfMissing) {
      appended.push(entry);
    }
  }

  const result = log
    .flatMap((entry, index) => {
      if (removed.has(index)) return [];
      const replacement = replacements.get(index);
      if (replacement) return [replacement];
      if (current.has(index) && assistantEntry(entry)) {
        return [
          {
            ...entry,
            assistantMessage: {
              finalized: true,
              ...(message.messageId ? { messageId: message.messageId } : {}),
            },
          },
        ];
      }
      return [entry];
    })
    .concat(appended);
  return appended.length ? trimAndCompactActivity(result) : result;
}
