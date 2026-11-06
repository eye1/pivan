// ── piCommandRouter — maps /slash commands to RPC actions ──

export type PiCommandAction =
  | { type: "rpc"; json: string; startCompacting?: boolean; lockInput?: boolean }
  | { type: "rpc+dispatch"; json: string; dispatchText: string }
  | { type: "error"; message: string }
  | { type: "rename"; name: string }
  | { type: "show-settings" }
  | { type: "auth-login"; providerRef?: string }
  | { type: "auth-logout" }
  | { type: "send-prompt" }
  | { type: "ignore" };

export interface PiCompactionOutcome {
  sessionId: string;
  reason: string;
  aborted?: boolean;
  willRetry?: boolean;
  errorMessage?: string;
  outcomeUnknown?: boolean;
}

/** Bounded, panel-lifetime IO correlation, never rendered session state. */
export function createCompactionRequestTracker() {
  let pending: { requestId: string; completed: boolean } | null = null;
  return {
    requested(requestId: string) {
      pending = { requestId, completed: false };
    },
    outcomeReceived() {
      if (pending) pending.completed = true;
    },
    takeResponse(requestId: unknown): "pending" | "completed" | null {
      if (!pending || pending.requestId !== requestId) return null;
      const result = pending.completed ? "completed" : "pending";
      pending = null;
      return result;
    },
    failed(requestId: string) {
      if (!pending || pending.requestId !== requestId || pending.completed) return false;
      pending = null;
      return true;
    },
    clear() {
      pending = null;
    },
  };
}
export type CompactionRequestTracker = ReturnType<typeof createCompactionRequestTracker>;

export function routePiCommand(text: string): PiCommandAction | null {
  if (!text.startsWith("/")) return null;
  const parts = text.slice(1).split(/\s+/);
  const cmd = parts[0].toLowerCase();

  switch (cmd) {
    case "ci-notifications-ready":
      return {
        type: "error",
        message: "Task-history CI notifications retired. Inspect protected-branch CI details.",
      };
    case "model":
      return { type: "rpc", json: JSON.stringify({ type: "get_available_models" }) };
    case "help":
      return { type: "ignore" };
    case "compact":
      return {
        type: "rpc",
        json: JSON.stringify({ type: "compact" }),
        startCompacting: true,
      };
    case "new":
    case "new-session":
      return { type: "rpc", json: JSON.stringify({ type: "new_session" }), lockInput: true };
    case "fork":
      return { type: "rpc", json: JSON.stringify({ type: "get_session_tree" }) };
    case "tree":
      return {
        type: "error",
        message:
          "/tree is not supported in GUI mode. Use /rewind or /fork to browse session entries.",
      };
    case "clone":
      return { type: "error", message: "/clone is only supported in CLI mode." };
    case "resume":
      return { type: "rpc", json: JSON.stringify({ type: "list_sessions" }) };
    case "settings":
      return { type: "show-settings" };
    case "reload":
      return {
        type: "error",
        message: "/reload is not supported. Close and reopen the Pi tab to reload extensions.",
      };
    case "name": {
      const newName = text.slice(5).trim();
      if (newName) return { type: "rename", name: newName };
      return {
        type: "error",
        message: "Usage: /name <session-name> — renames this AI session.",
      };
    }
    case "session":
      return {
        type: "error",
        message:
          "/session is not supported in GUI mode. Session stats are shown in the status bar below the input (context %, cost).",
      };
    case "login": {
      const providerRef = text.slice(6).trim();
      return providerRef ? { type: "auth-login", providerRef } : { type: "auth-login" };
    }
    case "logout":
      return { type: "auth-logout" };
    default:
      return { type: "send-prompt" };
  }
}

// ── piEditDiffParser — derive static diff content directly from edit tool input ──

export function buildEditDiffModels(input: unknown): { original: string; modified: string } {
  const args = input as { edits?: Array<{ oldText?: string; newText?: string }> } | undefined;
  const edits = Array.isArray(args?.edits) ? args.edits : [];
  if (edits.length === 0) {
    return { original: "", modified: "" };
  }

  const originalParts: string[] = [];
  const modifiedParts: string[] = [];

  edits.forEach((edit, index) => {
    const oldText = edit.oldText ?? "";
    const newText = edit.newText ?? "";

    if (edits.length > 1) {
      const label = `── edit ${index + 1}`;
      originalParts.push(label);
      modifiedParts.push(label);
    }

    originalParts.push(oldText);
    modifiedParts.push(newText);

    if (index < edits.length - 1) {
      originalParts.push("");
      modifiedParts.push("");
    }
  });

  return {
    original: originalParts.join("\n"),
    modified: modifiedParts.join("\n"),
  };
}

// ── Read-equivalent tool classification ──

const READ_EQUIVALENT_TOOLS = new Set(["read"]);

/**
 * Returns true when the tool is the canonical read-equivalent tool whose results
 * should populate Cockpit read widgets, be excluded from Largest tool results,
 * and render as read-file references in the Session tab feed.
 */
export function isReadEquivalentTool(toolName: string | undefined | null): boolean {
  const normalized = (toolName ?? "").toLowerCase();
  return READ_EQUIVALENT_TOOLS.has(normalized);
}

// ── piHarnessPanelUtils — pure utilities for the Pi Harness Panel ──

export function truncateJson(val: unknown, maxLen = 80): string {
  const str = typeof val === "string" ? val : JSON.stringify(val);
  return str.length <= maxLen ? str : str.slice(0, maxLen) + "...";
}

/** Extract a human-readable summary from tool call args. */
export function formatToolInput(name: string, input: unknown): string {
  const args = input as Record<string, unknown> | undefined;
  if (!args) return "";
  switch (name) {
    case "bash":
      return (args.command as string) || "";
    case "write":
    case "edit":
      return ((args.file_path as string) ?? (args.path as string)) || "";
    case "read":
      return ((args.path as string) ?? (args.file_path as string)) || "";
    case "grep":
      return (args.pattern as string) || "";
    case "task":
      return (args.description as string) || (args.prompt as string) || "";
    default:
      return "";
  }
}

export interface ToolDisplayInfo {
  icon: string;
  label: string;
  detail: string;
  detailKind: "code" | "path" | "text" | "json";
  className: string;
}

const TOOL_LABELS: Record<
  string,
  { icon: string; label: string; detailKind: ToolDisplayInfo["detailKind"]; className: string }
> = {
  bash: { icon: "$", label: "Bash", detailKind: "code", className: "pi-tool-bash" },
  read: { icon: "📖", label: "Read", detailKind: "path", className: "pi-tool-read" },
  write: { icon: "✍️", label: "Write", detailKind: "path", className: "pi-tool-write" },
  edit: { icon: "✂️", label: "Edit", detailKind: "path", className: "pi-tool-edit" },
  grep: { icon: "🔎", label: "Grep", detailKind: "text", className: "pi-tool-grep" },
  task: { icon: "🤖", label: "Task", detailKind: "text", className: "pi-tool-task" },
};

export function getToolDisplayInfo(name: string, input: unknown): ToolDisplayInfo {
  const known = TOOL_LABELS[name];
  const detail = formatToolInput(name, input) || truncateJson(input, 80);
  return {
    icon: known?.icon ?? "🔧",
    label: (known?.label ?? name) || "Tool",
    detail,
    detailKind: known?.detailKind ?? (detail.startsWith("{") ? "json" : "text"),
    className: known?.className ?? `pi-tool-${name || "unknown"}`,
  };
}

export function formatToolResultMeta(content: string): string {
  const lines = content.length === 0 ? 0 : content.split("\n").length;
  const chars = content.length;
  return `${lines} ${lines === 1 ? "line" : "lines"} · ${chars} ${chars === 1 ? "char" : "chars"}`;
}

// ── Command merge — deterministic merge from three sources ──

export interface CommandEntry {
  name: string;
  description: string;
  source: string;
}

/**
 * Merge builtin, RPC, and workspace command docs deterministically.
 * Precedence is workspace > rpc > builtin for every command name.
 * Result is de-duplicated by command name and sorted alphabetically.
 */
export function mergeCommands(
  builtins: CommandEntry[],
  rpcCommands: CommandEntry[],
  workspaceCommands: CommandEntry[],
): CommandEntry[] {
  const byName = new Map<string, CommandEntry>();
  for (const command of builtins) byName.set(command.name, command);
  for (const command of rpcCommands) byName.set(command.name, command);
  for (const command of workspaceCommands) byName.set(command.name, command);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ── buildTree — flatten linear chains into single-depth display items ──

import type { TreeEntry } from "../types/piRpc";

export function buildTree(
  entries: TreeEntry[],
): Array<TreeEntry & { depth: number; isLast: boolean }> {
  const result: Array<TreeEntry & { depth: number; isLast: boolean }> = [];
  const byParent: Record<string, TreeEntry[]> = {};
  const roots: TreeEntry[] = [];
  for (const e of entries) {
    if (e.parentId && entries.find((x) => x.id === e.parentId)) {
      (byParent[e.parentId] ??= []).push(e);
    } else {
      roots.push(e);
    }
  }
  for (const pid of Object.keys(byParent)) {
    const list = byParent[pid];
    list.forEach((e, i) => {
      (e as TreeEntry & { _isLastChild?: boolean })._isLastChild = i === list.length - 1;
    });
  }

  function walkChain(id: string, depth: number, prefixIsLast: boolean[]): void {
    const entry = entries.find((e) => e.id === id);
    if (!entry) return;
    const children = byParent[entry.id] ?? [];
    const isLast = (entry as TreeEntry & { _isLastChild?: boolean })._isLastChild ?? true;

    const hasBranching = children.length > 1;
    result.push({ ...entry, depth, isLast });

    if (children.length === 1) {
      walkChain(children[0].id, depth, prefixIsLast);
    } else if (hasBranching) {
      for (const child of children) {
        walkChain(child.id, depth + 1, [...prefixIsLast, isLast]);
      }
    }
  }

  for (const root of roots) {
    walkChain(root.id, 0, []);
  }
  return result;
}
