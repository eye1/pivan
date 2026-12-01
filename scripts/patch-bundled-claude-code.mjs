// Checked corrections for the one pinned Claude Code resource, never installed files.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

function replace(source, before, after, count = 1) {
  if (source.split(before).length !== count + 1)
    throw new Error("Claude Code patch anchor mismatch");
  return source.replaceAll(before, after);
}

/** Pure, exact-pin transform; exported for input/result and behavior regressions. */
export function patchClaudeCodeSource(relative, source) {
  if (relative === "src/transcript.ts") {
    source = replace(
      source,
      "  type ToolResultMessage,",
      "  type ToolCall,\n  type ToolResultMessage,",
    );
    source = replace(
      source,
      "  return messages.map((message) => {",
      "  const normalized = messages.map((message): Message => {",
    );
    return replace(
      source,
      "  });\n}\n\nfunction clone<T>(value: T): T {",
      `  });
  return answerOrphanedToolCalls(normalized);
}

// Port of upstream pi-claude-code PR #39 (pi-ai transformMessages behavior).
function answerOrphanedToolCalls(transformed: Message[]): Message[] {
  const result: Message[] = [];
  let pendingToolCalls: ToolCall[] = [];
  let existingToolResultIds = new Set<string>();
  const heldSystemMessages: Message[] = [];
  const closePendingToolCalls = () => {
    if (pendingToolCalls.length > 0) {
      for (const tc of pendingToolCalls) {
        if (!existingToolResultIds.has(tc.id)) {
          result.push({
            role: "toolResult",
            toolCallId: tc.id,
            toolName: tc.name,
            content: [{ type: "text", text: "No result provided" }],
            isError: true,
            timestamp: Date.now(),
          });
        }
      }
      pendingToolCalls = [];
      existingToolResultIds = new Set();
    }
    result.push(...heldSystemMessages);
    heldSystemMessages.length = 0;
  };
  for (let i = 0; i < transformed.length; i++) {
    const msg = transformed[i]!;
    if (msg.role === "assistant") {
      closePendingToolCalls();
      if (msg.stopReason === "error" || msg.stopReason === "aborted") {
        continue;
      }
      const toolCalls = msg.content.filter((b): b is ToolCall => b.type === "toolCall");
      if (toolCalls.length > 0) {
        pendingToolCalls = toolCalls;
        existingToolResultIds = new Set();
      }
      result.push(msg);
    } else if (msg.role === "toolResult") {
      existingToolResultIds.add(msg.toolCallId);
      result.push(msg);
    } else if (msg.role === "system") {
      if (pendingToolCalls.length > 0) {
        heldSystemMessages.push(msg);
      } else {
        result.push(msg);
      }
    } else if (msg.role === "user") {
      closePendingToolCalls();
      result.push(msg);
    } else {
      result.push(msg);
    }
  }
  closePendingToolCalls();
  return result;
}

function clone<T>(value: T): T {`,
    );
  }
  if (relative === "src/turn-relay.ts") {
    source = replace(
      source,
      "onEvent?: (event: AnthropicStreamEvent) => void",
      "onEvent?: (event: AnthropicStreamEvent, receivedMs?: number) => void",
      3,
    );
    source = replace(
      source,
      "  private readonly decoder = new TextDecoder();",
      "  private readonly decoder = new TextDecoder();\n  private receivedMs?: number;",
    );
    source = replace(
      source,
      "  feed(chunk: Uint8Array): void {",
      "  feed(chunk: Uint8Array): void {\n    // One receipt for every SSE frame in this upstream chunk, not parser work.\n    this.receivedMs = Math.floor(performance.now());",
    );
    return replace(
      source,
      "      this.onEvent?.(event);",
      "      this.onEvent?.(event, this.receivedMs);",
    );
  }
  if (relative === "src/claude-cli.ts") {
    source = replace(
      source,
      "    messages.splice(1, systemEnd - 1, ...(structuredClone(initialSystemMessages) as NativeRequestMessage[]));",
      `    // Per-message effort belongs to the original CLI request, not replayed history.
    const replaySystems = structuredClone(initialSystemMessages) as Array<NativeRequestMessage & { output_config?: unknown }>;
    for (const message of replaySystems) delete message.output_config;
    messages.splice(1, systemEnd - 1, ...replaySystems);`,
    );
    source = replace(
      source,
      "onEvent?: (event: AnthropicStreamEvent) => void",
      "onEvent?: (event: AnthropicStreamEvent, receivedMs?: number) => void",
    );
    source = replace(
      source,
      "    const deliver = (event: AnthropicStreamEvent) => {",
      "    const deliver = (event: AnthropicStreamEvent, receivedMs?: number) => {",
    );
    source = replace(
      source,
      "      input.onEvent?.(event);",
      "      input.onEvent?.(event, receivedMs);",
    );
    // Pi auto-retries only error text its classifier recognizes ("terminated").
    return replace(
      source,
      'reject(new Error(`Claude Code exited from signal ${signal ?? "unknown"}`));',
      'reject(new Error(`Claude Code process terminated by signal ${signal ?? "unknown"}`));',
    );
  }
  if (relative !== "src/stream.ts") throw new Error("Unsupported Claude Code patch target");
  source = replace(
    source,
    "  type AssistantMessage,",
    "  type AssistantMessage,\n  type AssistantMessageEvent,",
  );
  source = replace(
    source,
    "  private sawContentEvent = false;",
    "  private sawContentEvent = false;\n  private receivedMs?: number;",
  );
  source = replace(
    source,
    "  event(event: AnthropicStreamEvent): void {",
    "  event(event: AnthropicStreamEvent, receivedMs?: number): void {\n    this.receivedMs = receivedMs;",
  );
  source = replace(
    source,
    "    const authoritative = nativeContent(message.content);",
    "    // Completion synthesis has no upstream streaming receipt.\n    this.receivedMs = undefined;\n    const authoritative = nativeContent(message.content);",
  );
  source = replace(source, "this.stream.push(", "this.emit(", 19);
  source = replace(
    source,
    "  private startBlock(nativeIndex: number, native: NativeContentBlock): void {",
    `  private emit(event: AssistantMessageEvent): void {
    // Numeric provenance rides the existing event; no extra IO or retained content.
    this.stream.push(this.receivedMs === undefined ? event : {
      ...event,
      streamTiming: { basis: "anthropicSse", receivedMs: this.receivedMs },
    } as AssistantMessageEvent);
  }

  private startBlock(nativeIndex: number, native: NativeContentBlock): void {`,
  );
  return replace(
    source,
    "        onEvent: (event) => translator.event(event),",
    "        onEvent: (event, receivedMs) => translator.event(event, receivedMs),",
  );
}

function applyBundle(bundle) {
  if (!bundle) throw new Error("Usage: patch-bundled-claude-code.mjs <source-bundle>");
  const manifest = JSON.parse(readFileSync(join(bundle, "claude-code-resource.json")));
  const root = realpathSync(join(bundle, "node_modules", manifest.package));
  const hash = (text) => createHash("sha256").update(text).digest("hex");
  const changes = [];
  for (const relative of [
    "src/turn-relay.ts",
    "src/claude-cli.ts",
    "src/stream.ts",
    "src/transcript.ts",
  ]) {
    const path = realpathSync(join(root, relative));
    if (!path.startsWith(root + sep)) throw new Error("Claude Code patch escapes package");
    const source = readFileSync(path, "utf8");
    const expected = manifest.sha256[relative];
    if (hash(source) === expected) continue;
    const upstream =
      relative === "src/transcript.ts"
        ? manifest.interruptedReplayPatch.upstreamSha256
        : manifest.streamTimingPatch.upstreamSha256[relative];
    if (hash(source) !== upstream) {
      throw new Error(`Unexpected Claude Code patch input: ${relative}`);
    }
    const patched = patchClaudeCodeSource(relative, source);
    if (hash(patched) !== expected)
      throw new Error(`Claude Code patch result mismatch: ${relative}`);
    changes.push([path, patched]);
  }
  // Validate every target before writing any bytes; warm runs are no-ops.
  for (const [path, patched] of changes) writeFileSync(path, patched);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  applyBundle(process.argv[2]);
}
