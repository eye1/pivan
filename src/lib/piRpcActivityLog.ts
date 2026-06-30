import type {
  PiRpcActivityEntry,
  PiRpcActivityHydrateRef,
  ReadResultSizeMetadata,
} from "../store/slices/piRpcSlice";
import { isReadEquivalentTool } from "./pi";

const FULL_ACTIVITY_WINDOW = 200;
const DIFF_ACTIVITY_WINDOW = 1000;
const COMPACT_DETAIL_CHARS = 180;

function textSummary(text: string, maxChars = COMPACT_DETAIL_CHARS): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars)}…`;
}

function byteLength(value: unknown): number {
  if (typeof value === "string") return value.length;
  try {
    return JSON.stringify(value).length;
  } catch {
    return 0;
  }
}

export function measureExactResultBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function measureReadResultSize(text: string): ReadResultSizeMetadata {
  const lines = text.length === 0 ? 0 : text.split("\n").length;
  const chars = text.length;
  return {
    lines,
    chars,
    bytes: measureExactResultBytes(text),
    label: `${lines} ${lines === 1 ? "line" : "lines"} · ${chars} ${chars === 1 ? "char" : "chars"}`,
  };
}

function lineCharMeta(text: string): string {
  return measureReadResultSize(text).label;
}

export function compactionStatusLabel(reason: string): string {
  if (reason === "manual") return "Compacting context...";
  if (reason === "overflow") return "Context overflow detected, Auto-compacting...";
  return "Auto-compacting...";
}

export function toolInputPath(input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  if (!raw) return "";
  return (raw.file_path as string) ?? (raw.path as string) ?? "";
}

function toolInputDetail(input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  if (!raw) return "";
  const path = toolInputPath(input);
  const command = raw.command as string | undefined;
  return path || command || textSummary(JSON.stringify(input));
}

function hydratableEntryRef(entry: PiRpcActivityEntry): PiRpcActivityHydrateRef | undefined {
  if (
    entry.type === "text" ||
    entry.type === "thinking" ||
    entry.type === "tool-use" ||
    entry.type === "tool-result"
  ) {
    return entry.hydrateRef;
  }
  return undefined;
}

function compactHydrationFields(entry: PiRpcActivityEntry) {
  const hydrateRef = hydratableEntryRef(entry);
  return hydrateRef ? { hydrateRef } : {};
}

function compactActivityEntry(entry: PiRpcActivityEntry): PiRpcActivityEntry {
  if (entry.type === "compact") return entry;
  switch (entry.type) {
    case "text":
      return {
        type: "compact",
        id: `text:${entry.ts}`,
        title: "Assistant",
        detail: textSummary(entry.delta),
        meta: lineCharMeta(entry.delta),
        originalType: entry.type,
        ts: entry.ts,
        ...compactHydrationFields(entry),
      };
    case "thinking":
      return {
        type: "compact",
        id: `thinking:${entry.ts}`,
        title: "Thinking",
        detail: textSummary(entry.delta),
        meta: lineCharMeta(entry.delta),
        originalType: entry.type,
        ts: entry.ts,
        ...compactHydrationFields(entry),
      };
    case "tool-use":
      return {
        type: "compact",
        id: `tool-use:${entry.id}`,
        title: `Tool: ${entry.name}`,
        detail: toolInputDetail(entry.input),
        meta: `input ${byteLength(entry.input)} chars`,
        originalType: entry.type,
        ts: entry.ts,
        toolUseId: entry.id,
        toolName: entry.name,
        ...(toolInputPath(entry.input) ? { filePath: toolInputPath(entry.input) } : {}),
        ...compactHydrationFields(entry),
      };
    case "tool-result": {
      const diffMeta = entry.diffPayload?.hunks?.length
        ? ` · ${entry.diffPayload.hunks.length} hunks`
        : "";
      const resultMeta = entry.resultMeta ?? lineCharMeta(entry.content);
      const exactResultBytes =
        entry.exactResultBytes ??
        (isReadEquivalentTool(entry.toolName) ? undefined : measureExactResultBytes(entry.content));
      return {
        type: "compact",
        id: `tool-result:${entry.toolUseId}:${entry.ts}`,
        title: entry.toolName ? `Result: ${entry.toolName}` : "Tool result",
        detail: entry.filePath || textSummary(entry.content),
        meta: `${entry.isError ? "error" : resultMeta}${diffMeta}`,
        originalType: entry.type,
        ts: entry.ts,
        toolUseId: entry.toolUseId,
        ...(entry.toolName ? { toolName: entry.toolName } : {}),
        ...(entry.filePath ? { filePath: entry.filePath } : {}),
        ...(entry.diffRecordId ? { diffRecordId: entry.diffRecordId } : {}),
        isError: entry.isError,
        resultMeta,
        ...(typeof exactResultBytes === "number" &&
        Number.isFinite(exactResultBytes) &&
        exactResultBytes >= 0
          ? { exactResultBytes }
          : {}),
        ...(entry.readSize ? { readSize: entry.readSize } : {}),
        ...compactHydrationFields(entry),
      };
    }
    case "question":
      return {
        type: "compact",
        id: `question:${entry.id}`,
        title: "Question",
        detail: entry.label,
        meta: entry.method,
        originalType: entry.type,
        ts: entry.ts,
      };
    case "user-input":
      return {
        type: "compact",
        id: `user:${entry.ts}`,
        title: "User",
        detail: textSummary(entry.text),
        meta: lineCharMeta(entry.text),
        originalType: entry.type,
        ts: entry.ts,
      };
    case "initial-prompt":
      return {
        type: "compact",
        id: `initial-prompt:${entry.ts}`,
        title: "Initial prompt",
        detail: textSummary(entry.text),
        meta: lineCharMeta(entry.text),
        originalType: entry.type,
        ts: entry.ts,
      };
    case "status":
      return {
        type: "compact",
        id: `status:${entry.ts}`,
        title: "Status",
        detail: entry.status,
        originalType: entry.type,
        ts: entry.ts,
      };
    case "tool-call-streaming":
      return {
        type: "compact",
        id: `streaming:${entry.id}`,
        title: `Streaming: ${entry.name || "tool"}`,
        detail: textSummary(entry.partialArgs),
        meta: `${entry.partialArgs.length} chars`,
        originalType: entry.type,
        ts: entry.ts,
      };
  }
}

function isDiffActivityEntry(entry: PiRpcActivityEntry): boolean {
  return entry.type === "tool-result" && Boolean(entry.diffRecordId || entry.diffPayload);
}

function hydrateRefQueueKey(entry: PiRpcActivityEntry): string | null {
  if (entry.type === "text" || entry.type === "thinking") {
    return `${entry.type}:${entry.delta}`;
  }
  if (entry.type === "tool-use") {
    return `tool-use:${entry.id}`;
  }
  if (entry.type === "tool-result") {
    return `tool-result:${entry.toolUseId}:${entry.toolName ?? ""}`;
  }
  if (entry.type === "compact") {
    return [
      "compact",
      entry.originalType,
      entry.title,
      entry.detail ?? "",
      entry.meta ?? "",
      entry.toolUseId ?? "",
      entry.toolName ?? "",
      entry.filePath ?? "",
      entry.resultMeta ?? "",
      entry.exactResultBytes ?? "",
    ].join("\u0000");
  }
  return null;
}

function enqueueHydrateRef(
  queues: Map<string, PiRpcActivityHydrateRef[]>,
  entry: PiRpcActivityEntry,
): void {
  const hydrateRef =
    hydratableEntryRef(entry) ?? (entry.type === "compact" ? entry.hydrateRef : undefined);
  if (!hydrateRef) return;
  const keys = new Set<string>();
  const key = hydrateRefQueueKey(entry);
  if (key) keys.add(key);
  if (entry.type !== "compact") {
    const compactKey = hydrateRefQueueKey(compactActivityEntry(entry));
    if (compactKey) keys.add(compactKey);
  }
  for (const queuedKey of keys) {
    const queue = queues.get(queuedKey) ?? [];
    queue.push(hydrateRef);
    queues.set(queuedKey, queue);
  }
}

function takeHydrateRef(
  queues: Map<string, PiRpcActivityHydrateRef[]>,
  entry: PiRpcActivityEntry,
): PiRpcActivityHydrateRef | undefined {
  const key = hydrateRefQueueKey(entry);
  if (!key) return undefined;
  const queue = queues.get(key);
  if (!queue?.length) return undefined;
  return queue.shift();
}

function attachHydrateRef(
  entry: PiRpcActivityEntry,
  hydrateRef: PiRpcActivityHydrateRef,
): PiRpcActivityEntry {
  if (
    entry.type === "text" ||
    entry.type === "thinking" ||
    entry.type === "tool-use" ||
    entry.type === "tool-result" ||
    entry.type === "compact"
  ) {
    return { ...entry, hydrateRef };
  }
  return entry;
}

function compactHistoricalActivity(log: PiRpcActivityEntry[]): PiRpcActivityEntry[] {
  const fullActivityStart = Math.max(0, log.length - FULL_ACTIVITY_WINDOW);
  let diffEntriesSeenFromNewest = 0;
  const keepRaw = new Array<boolean>(log.length).fill(false);

  for (let index = log.length - 1; index >= 0; index -= 1) {
    const entry = log[index];
    if (index >= fullActivityStart) {
      keepRaw[index] = true;
    }
    if (isDiffActivityEntry(entry)) {
      diffEntriesSeenFromNewest += 1;
      if (diffEntriesSeenFromNewest <= DIFF_ACTIVITY_WINDOW) {
        keepRaw[index] = true;
      }
    }
  }

  return log.map((entry, index) => (keepRaw[index] ? entry : compactActivityEntry(entry)));
}

export function trimAndCompactActivity(log: PiRpcActivityEntry[]): PiRpcActivityEntry[] {
  return compactHistoricalActivity(log);
}

export function restoreHydrateRefsFromDurableActivity(
  currentLog: PiRpcActivityEntry[],
  durableEntries: PiRpcActivityEntry[],
): PiRpcActivityEntry[] {
  const queues = new Map<string, PiRpcActivityHydrateRef[]>();
  for (const entry of durableEntries) {
    enqueueHydrateRef(queues, entry);
  }
  for (const entry of compactHistoricalActivity(durableEntries)) {
    enqueueHydrateRef(queues, entry);
  }

  let changed = false;
  const restored = currentLog.map((entry) => {
    if (hydratableEntryRef(entry) || (entry.type === "compact" && entry.hydrateRef)) return entry;
    const hydrateRef = takeHydrateRef(queues, entry);
    if (!hydrateRef) return entry;
    changed = true;
    return attachHydrateRef(entry, hydrateRef);
  });

  return changed ? restored : currentLog;
}
