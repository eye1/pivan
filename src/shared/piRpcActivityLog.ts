import type {
  PiRpcActivityEntry,
  PiRpcActivityHydrateRef,
  ReadResultSizeMetadata,
} from "./piActivity";
import { isReadEquivalentTool } from "./pi";
import { hideAnsweredMarks } from "./piAnsweredMark";

export function isHydratableActivityType(type: string): boolean {
  return ["text", "thinking", "tool-use", "tool-result", "user-input", "initial-prompt"].includes(
    type,
  );
}

function operatorKey(entry: PiRpcActivityEntry): string | undefined {
  if (entry.type === "user-input" || entry.type === "initial-prompt") return entry.operatorKey;
  if (
    entry.type === "compact" &&
    (entry.originalType === "user-input" || entry.originalType === "initial-prompt")
  )
    return entry.operatorKey;
  return undefined;
}

export function normalizeToolDurationMs(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
    ? value
    : null;
}

const FULL_ACTIVITY_WINDOW = 200;
const DIFF_ACTIVITY_WINDOW = 1000;
const FULL_ACTIVITY_BODY_CHAR_BUDGET = 1_000_000;
const COMPACT_DETAIL_CHARS = 180;

export function hasAssistantLineBreak(text: string): boolean {
  return /[\r\n\u2028\u2029]/.test(text.trim());
}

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

function textChars(value?: string | null): number {
  return typeof value === "string" ? value.length : 0;
}

function retainedActivityBodyChars(entry: PiRpcActivityEntry): number {
  switch (entry.type) {
    case "text":
    case "thinking":
      return entry.delta.length;
    case "tool-use":
      return byteLength(entry.input);
    case "tool-result":
      return (
        entry.content.length +
        textChars(entry.diffPayload?.before) +
        textChars(entry.diffPayload?.after) +
        (entry.diffPayload?.hunks ?? []).reduce(
          (total, hunk) => total + textChars(hunk.oldText) + textChars(hunk.newText),
          0,
        )
      );
    case "question":
      return textChars(entry.label) + byteLength(entry.options ?? []);
    case "user-input":
    case "initial-prompt":
      return entry.text.length;
    case "tool-call-streaming":
      return entry.partialArgs.length;
    case "tool-output-streaming":
      return entry.content.length;
    case "compact":
      return entry.hydratedEntry ? retainedActivityBodyChars(entry.hydratedEntry) : 0;
    case "status":
      return entry.status.length;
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
    entry.type === "tool-result" ||
    entry.type === "user-input" ||
    entry.type === "initial-prompt"
  ) {
    return entry.hydrateRef;
  }
  return undefined;
}

function compactHydrationFields(entry: PiRpcActivityEntry) {
  const hydrateRef = hydratableEntryRef(entry);
  const origin =
    entry.type === "tool-use" || entry.type === "tool-result" ? entry.origin : undefined;
  return { ...(hydrateRef ? { hydrateRef } : {}), ...(origin ? { origin } : {}) };
}

function compactTextEntry(
  entry: Extract<PiRpcActivityEntry, { type: "text" }>,
  containsQuestionnaire: boolean,
  answeredKeys?: string[],
): PiRpcActivityEntry {
  const shown = hideAnsweredMarks(entry.delta);
  return {
    type: "compact",
    id: `text:${entry.traceId ?? entry.ts}`,
    traceId: entry.traceId,
    title: "Assistant",
    ...(containsQuestionnaire ? { containsQuestionnaire: true } : {}),
    ...(answeredKeys ? { answeredKeys } : {}),
    assistantMessage: entry.assistantMessage,
    ...(hasAssistantLineBreak(shown) ? { hasLineBreak: true } : {}),
    detail: textSummary(shown),
    meta: lineCharMeta(shown),
    originalType: entry.type,
    ts: entry.ts,
    ...compactHydrationFields(entry),
  };
}

function compactActivityEntry(
  entry: PiRpcActivityEntry,
  containsQuestionnaire = false,
  questionnaireAnswerKey?: string,
  answeredKeys?: string[],
): PiRpcActivityEntry {
  if (entry.type === "compact") return entry;
  switch (entry.type) {
    case "text":
      return compactTextEntry(entry, containsQuestionnaire, answeredKeys);
    case "thinking":
      return {
        type: "compact",
        id: `thinking:${entry.traceId ?? entry.ts}`,
        traceId: entry.traceId,
        title: "Thinking",
        assistantMessage: entry.assistantMessage,
        detail: textSummary(entry.delta),
        meta: lineCharMeta(entry.delta),
        originalType: entry.type,
        ts: entry.ts,
        ...compactHydrationFields(entry),
      };
    case "tool-use": {
      const inputPath = toolInputPath(entry.input);
      return {
        type: "compact",
        id: `tool-use:${entry.id}`,
        title: `Tool: ${entry.name}`,
        detail: toolInputDetail(entry.input),
        ...(!inputPath &&
        typeof (entry.input as Record<string, unknown> | null)?.command === "string" &&
        toolInputDetail(entry.input) === (entry.input as Record<string, unknown>).command
          ? { toolInputDetailSource: "command" as const }
          : {}),
        meta: `input ${byteLength(entry.input)} chars`,
        originalType: entry.type,
        ts: entry.ts,
        toolUseId: entry.id,
        toolName: entry.name,
        ...(isReadEquivalentTool(entry.name)
          ? { readArguments: typeof inputPath === "string" && inputPath ? { path: inputPath } : {} }
          : {}),
        ...(inputPath ? { filePath: inputPath } : {}),
        ...compactHydrationFields(entry),
      };
    }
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
        isError: entry.isError,
        resultMeta,
        ...(typeof exactResultBytes === "number" &&
        Number.isFinite(exactResultBytes) &&
        exactResultBytes >= 0
          ? { exactResultBytes }
          : {}),
        ...(entry.readSize ? { readSize: entry.readSize } : {}),
        ...(entry.inferredReads?.length ? { inferredReads: entry.inferredReads } : {}),
        ...(normalizeToolDurationMs(entry.durationMs) !== null
          ? { durationMs: entry.durationMs, durationBasis: entry.durationBasis ?? "observed" }
          : {}),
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
    case "user-input": {
      const answerKey = entry.questionnaireAnswerKey ?? questionnaireAnswerKey;
      return {
        type: "compact",
        id: `user:${entry.traceId ?? entry.ts}`,
        traceId: entry.traceId,
        title: "User",
        operatorKey: operatorKey(entry),
        ...(answerKey ? { questionnaireAnswerKey: answerKey } : {}),
        ...compactHydrationFields(entry),
        detail: textSummary(entry.text),
        meta: lineCharMeta(entry.text),
        originalType: entry.type,
        ts: entry.ts,
      };
    }
    case "initial-prompt":
      return {
        type: "compact",
        id: `initial-prompt:${entry.traceId ?? entry.ts}`,
        traceId: entry.traceId,
        title: "Initial prompt",
        operatorKey: operatorKey(entry),
        initialPrompt: {
          source: entry.source,
          runId: entry.runId,
          taskPath: entry.taskPath,
          cockpitSessionId: entry.cockpitSessionId,
        },
        ...compactHydrationFields(entry),
        detail: textSummary(entry.text),
        meta: lineCharMeta(entry.text),
        originalType: entry.type,
        ts: entry.ts,
      };
    case "status":
      return {
        type: "compact",
        id: `status:${entry.traceId ?? entry.ts}`,
        title: "Status",
        detail: entry.status,
        ...(entry.delivery ? { delivery: entry.delivery } : {}),
        ...(entry.traceId ? { traceId: entry.traceId } : {}),
        ...(entry.debugOnly ? { debugOnly: true } : {}),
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
    case "tool-output-streaming":
      return {
        type: "compact",
        id: `tool-output:${entry.toolUseId}`,
        title: entry.toolName ? `Output: ${entry.toolName}` : "Tool output",
        detail: textSummary(entry.content),
        meta: `${entry.content.length} chars`,
        originalType: entry.type,
        ts: entry.ts,
        toolUseId: entry.toolUseId,
        ...(entry.toolName ? { toolName: entry.toolName } : {}),
      };
  }
}

function isDiffActivityEntry(entry: PiRpcActivityEntry): boolean {
  return entry.type === "tool-result" && Boolean(entry.diffPayload);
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
    entry.type === "user-input" ||
    entry.type === "initial-prompt" ||
    entry.type === "compact"
  ) {
    return { ...entry, hydrateRef };
  }
  return entry;
}

interface ActivityCompactionOptions {
  keepFull?: ReadonlySet<number>;
  questionnaireIndexes?: { has(index: number): boolean };
  questionnaireAnswerKeys?: ReadonlyMap<number, string>;
  answeredKeys?: ReadonlyMap<number, string[]>;
}

function compactHistoricalActivity(
  log: PiRpcActivityEntry[],
  {
    keepFull,
    questionnaireIndexes,
    questionnaireAnswerKeys,
    answeredKeys,
  }: ActivityCompactionOptions = {},
): PiRpcActivityEntry[] {
  let recentEntriesSeenFromNewest = 0;
  let diffEntriesSeenFromNewest = 0;
  let retainedFullBodyChars = 0;
  const keepRaw = new Array<boolean>(log.length).fill(false);

  function markRaw(index: number, bodyChars: number): void {
    if (keepRaw[index]) return;
    keepRaw[index] = true;
    retainedFullBodyChars += bodyChars;
  }

  for (let index = log.length - 1; index >= 0; index -= 1) {
    const entry = log[index];
    const bodyChars = retainedActivityBodyChars(entry);
    const isLatestEntry = index === log.length - 1;
    const withinBodyBudget = retainedFullBodyChars + bodyChars <= FULL_ACTIVITY_BODY_CHAR_BUDGET;

    if (recentEntriesSeenFromNewest < FULL_ACTIVITY_WINDOW) {
      recentEntriesSeenFromNewest += 1;
      if (isLatestEntry || bodyChars === 0 || withinBodyBudget) {
        markRaw(index, bodyChars);
      }
    }

    if (isDiffActivityEntry(entry)) {
      diffEntriesSeenFromNewest += 1;
      if (
        diffEntriesSeenFromNewest <= DIFF_ACTIVITY_WINDOW &&
        (isLatestEntry || bodyChars === 0 || withinBodyBudget)
      ) {
        markRaw(index, bodyChars);
      }
    }
  }

  return log.map((entry, index) =>
    keepRaw[index] || keepFull?.has(index)
      ? entry
      : compactActivityEntry(
          entry,
          questionnaireIndexes?.has(index),
          questionnaireAnswerKeys?.get(index),
          answeredKeys?.get(index),
        ),
  );
}

export function trimAndCompactActivity(
  log: PiRpcActivityEntry[],
  options?: ActivityCompactionOptions,
): PiRpcActivityEntry[] {
  return compactHistoricalActivity(log, options);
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

  const operators = new Map<string, PiRpcActivityHydrateRef[]>();
  for (const entry of durableEntries) {
    const key = operatorKey(entry);
    const ref =
      hydratableEntryRef(entry) ?? (entry.type === "compact" ? entry.hydrateRef : undefined);
    if (key && ref) operators.set(key, [...(operators.get(key) ?? []), ref]);
  }
  const currentOperators = new Map<string, number>();
  for (const entry of currentLog) {
    const key = operatorKey(entry);
    if (key) currentOperators.set(key, (currentOperators.get(key) ?? 0) + 1);
  }
  let changed = false;
  const restored = currentLog.map((entry) => {
    if (hydratableEntryRef(entry) || (entry.type === "compact" && entry.hydrateRef)) return entry;
    const isOperator =
      entry.type === "user-input" ||
      entry.type === "initial-prompt" ||
      (entry.type === "compact" &&
        (entry.originalType === "user-input" || entry.originalType === "initial-prompt"));
    const candidates = operators.get(operatorKey(entry) ?? "");
    const hydrateRef = isOperator
      ? candidates?.length === 1 && currentOperators.get(operatorKey(entry) ?? "") === 1
        ? candidates[0]
        : undefined
      : takeHydrateRef(queues, entry);
    if (!hydrateRef) return entry;
    changed = true;
    return attachHydrateRef(entry, hydrateRef);
  });

  return changed ? restored : currentLog;
}
