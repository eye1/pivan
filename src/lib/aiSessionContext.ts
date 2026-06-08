import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

type AiSessionMessageKind = "assistant" | "thinking";

export interface AiSessionMessage {
  id: string;
  kind: AiSessionMessageKind;
  label: string;
  body: string;
  preview: string;
  ts: number;
  isCompacted: boolean;
}

export interface FailedToolCallSummary {
  id: string;
  name: string;
  summary: string;
  result: string;
  ts: number;
  input?: unknown;
  filePath?: string | null;
}

interface ContextLoadSummary {
  kind: "skill" | "command";
  name: string;
  path: string;
  readCount: number;
  lastReadTs: number;
}

export interface AiSessionContext {
  messages: AiSessionMessage[];
  latestAssistantMessage: AiSessionMessage | null;
  failedToolCalls: FailedToolCallSummary[];
  contextLoads: ContextLoadSummary[];
}

interface ToolUseSnapshot {
  id: string;
  name: string;
  input: unknown;
  path: string | null;
  ts: number;
}

function previewText(value: string, maxChars = 420): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}…`;
}

function toolInputPath(input: unknown): string | null {
  const raw = input as Record<string, unknown> | null | undefined;
  const path = raw?.file_path ?? raw?.path;
  return typeof path === "string" && path.trim() ? path : null;
}

function toolInputSummary(input: unknown): string {
  const raw = input as Record<string, unknown> | null | undefined;
  const path = toolInputPath(input);
  if (path) return path;
  const command = raw?.command;
  if (typeof command === "string" && command.trim()) return command;
  try {
    const json = JSON.stringify(input ?? {});
    return previewText(json, 160);
  } catch {
    return "tool input";
  }
}

function compactToolName(entry: Extract<PiRpcActivityEntry, { type: "compact" }>): string {
  if (entry.toolName) return entry.toolName;
  if (entry.title.startsWith("Tool: ")) return entry.title.slice("Tool: ".length);
  if (entry.title.startsWith("Result: ")) return entry.title.slice("Result: ".length);
  return entry.title;
}

function contextLoadFromPath(
  path: string | null | undefined,
): Pick<ContextLoadSummary, "kind" | "name" | "path"> | null {
  if (!path) return null;
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const lowerParts = parts.map((part) => part.toLowerCase());

  const skillIndex = lowerParts.lastIndexOf("skills");
  if (skillIndex !== -1) {
    const next = parts[skillIndex + 1];
    if (next && next.toLowerCase() !== "skill.md") {
      return { kind: "skill", name: next, path };
    }
  }

  const commandsIndex = lowerParts.lastIndexOf("commands");
  const configRootIndex = Math.max(
    lowerParts.lastIndexOf(".claude"),
    lowerParts.lastIndexOf(".pi"),
  );
  const lastPart = parts[parts.length - 1] ?? "";
  const isCommandDoc =
    configRootIndex !== -1 && commandsIndex > configRootIndex && /\.md$/i.test(lastPart);
  if (isCommandDoc) {
    const fileName = lastPart || "command";
    const name = fileName.replace(/\.md$/i, "");
    if (name) return { kind: "command", name, path };
  }

  return null;
}

function readDedupKey(toolUseId: string | null | undefined, path: string): string {
  return toolUseId ? `tool:${toolUseId}` : `path:${path}`;
}

function addContextLoad(
  loads: Map<string, ContextLoadSummary>,
  countedReads: Set<string>,
  path: string | null | undefined,
  ts: number,
  toolUseId?: string | null,
): void {
  const load = contextLoadFromPath(path);
  if (!load) return;
  const dedupKey = readDedupKey(toolUseId, load.path);
  if (countedReads.has(dedupKey)) return;
  countedReads.add(dedupKey);

  const summaryKey = `${load.kind}:${load.name}`;
  const previous = loads.get(summaryKey);
  loads.set(summaryKey, {
    ...load,
    readCount: (previous?.readCount ?? 0) + 1,
    lastReadTs: Math.max(previous?.lastReadTs ?? 0, ts),
  });
}

function messageFromEntry(entry: PiRpcActivityEntry, index: number): AiSessionMessage | null {
  if (entry.type === "text") {
    return {
      id: `assistant:${entry.ts}:${index}`,
      kind: "assistant",
      label: "Assistant",
      body: entry.delta,
      preview: previewText(entry.delta),
      ts: entry.ts,
      isCompacted: false,
    };
  }
  if (entry.type === "thinking") {
    return {
      id: `thinking:${entry.ts}:${index}`,
      kind: "thinking",
      label: entry.complete ? "Thinking" : "Thinking · live",
      body: entry.delta,
      preview: previewText(entry.delta),
      ts: entry.ts,
      isCompacted: false,
    };
  }
  if (
    entry.type === "compact" &&
    (entry.originalType === "text" || entry.originalType === "thinking")
  ) {
    const kind: AiSessionMessageKind = entry.originalType === "text" ? "assistant" : "thinking";
    const body = entry.detail ?? entry.title;
    return {
      id: `${kind}:compact:${entry.id}:${index}`,
      kind,
      label: kind === "assistant" ? "Assistant" : "Thinking",
      body,
      preview: previewText(body),
      ts: entry.ts,
      isCompacted: true,
    };
  }
  return null;
}

export function deriveAiSessionContext(activityLog: PiRpcActivityEntry[]): AiSessionContext {
  const messages: AiSessionMessage[] = [];
  const failedToolCalls: FailedToolCallSummary[] = [];
  const toolUses = new Map<string, ToolUseSnapshot>();
  const readToolUses: ToolUseSnapshot[] = [];
  const readResultsSeen = new Set<string>();
  const contextLoads = new Map<string, ContextLoadSummary>();
  const countedContextReads = new Set<string>();

  activityLog.forEach((entry, index) => {
    const message = messageFromEntry(entry, index);
    if (message) messages.push(message);

    if (entry.type === "tool-use") {
      const path = toolInputPath(entry.input);
      toolUses.set(entry.id, {
        id: entry.id,
        name: entry.name,
        input: entry.input,
        path,
        ts: entry.ts,
      });
      if (entry.name.toLowerCase() === "read") readToolUses.push(toolUses.get(entry.id)!);
      return;
    }

    if (entry.type === "tool-result") {
      const toolUse = toolUses.get(entry.toolUseId);
      const name = entry.toolName ?? toolUse?.name ?? "tool";
      const path = entry.filePath ?? toolUse?.path ?? null;
      if (name.toLowerCase() === "read") {
        readResultsSeen.add(entry.toolUseId);
        if (!entry.isError) {
          addContextLoad(contextLoads, countedContextReads, path, entry.ts, entry.toolUseId);
        }
      }
      if (entry.isError) {
        failedToolCalls.push({
          id: entry.toolUseId,
          name,
          summary: path ?? toolInputSummary(toolUse?.input),
          result: previewText(entry.resultMeta ?? entry.content ?? "error", 240),
          ts: entry.ts,
          input: toolUse?.input,
          filePath: path,
        });
      }
      return;
    }

    if (entry.type === "compact" && entry.originalType === "tool-result") {
      const name = compactToolName(entry);
      if (name.toLowerCase() === "read" && !entry.isError) {
        addContextLoad(
          contextLoads,
          countedContextReads,
          entry.filePath,
          entry.ts,
          entry.toolUseId ?? entry.id,
        );
      }
      if (entry.isError) {
        failedToolCalls.push({
          id: entry.toolUseId ?? entry.id,
          name,
          summary: entry.filePath ?? entry.detail ?? "tool result",
          result: previewText(entry.resultMeta ?? entry.meta ?? entry.detail ?? "error", 240),
          ts: entry.ts,
          filePath: entry.filePath ?? null,
        });
      }
    }
  });

  for (const readUse of readToolUses) {
    if (readResultsSeen.has(readUse.id)) continue;
    addContextLoad(contextLoads, countedContextReads, readUse.path, readUse.ts, readUse.id);
  }

  const sortedMessages = messages.sort((left, right) => right.ts - left.ts);
  const latestAssistantMessage =
    sortedMessages.find((message) => message.kind === "assistant") ?? sortedMessages[0] ?? null;

  return {
    messages: sortedMessages,
    latestAssistantMessage,
    failedToolCalls: failedToolCalls.sort((left, right) => right.ts - left.ts),
    contextLoads: Array.from(contextLoads.values()).sort(
      (left, right) => right.lastReadTs - left.lastReadTs,
    ),
  };
}
