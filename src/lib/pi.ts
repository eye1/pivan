// ── piCommandRouter — maps /slash commands to RPC actions ──

export type PiCommandAction =
  | { type: "rpc"; json: string; startCompacting?: boolean; lockInput?: boolean }
  | { type: "rpc+dispatch"; json: string; dispatchText: string }
  | { type: "error"; message: string }
  | { type: "rename"; name: string }
  | { type: "show-settings" }
  | { type: "send-prompt" }
  | { type: "ignore" };

export function routePiCommand(
  text: string,
  onRename?: (name: string) => void,
): PiCommandAction | null {
  if (!text.startsWith("/")) return null;
  const parts = text.slice(1).split(/\s+/);
  const cmd = parts[0].toLowerCase();

  switch (cmd) {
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
      if (newName && onRename) return { type: "rename", name: newName };
      return {
        type: "error",
        message: "Usage: /name <new-tab-name> — renames this tab.",
      };
    }
    case "session":
      return {
        type: "error",
        message:
          "/session is not supported in GUI mode. Session stats are shown in the status bar below the input (context %, cost).",
      };
    case "login":
    case "logout":
      return {
        type: "error",
        message: `/${cmd} is only supported in CLI mode. Manage auths via the terminal.`,
      };
    default:
      return { type: "send-prompt" };
  }
}

// ── piEditDiffParser — parse pi CLI diff format for Monaco DiffEditor ──

export function parseEditDiff(diffText: string): { original: string; modified: string } {
  const origLines: string[] = [];
  const modLines: string[] = [];
  for (const line of diffText.split("\n")) {
    const m = line.match(/^([+\- ])\s*\d*\s*(.*)$/);
    if (m) {
      const marker = m[1];
      const text = m[2];
      if (marker === "-") origLines.push(text);
      else if (marker === "+") modLines.push(text);
      else {
        origLines.push(text);
        modLines.push(text);
      }
    } else {
      origLines.push(line);
      modLines.push(line);
    }
  }
  return { original: origLines.join("\n"), modified: modLines.join("\n") };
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

/** Extract a streaming preview from partial tool args JSON string. */
export function extractStreamingPreview(argsJson: string): string {
  if (!argsJson) return "...";
  // Try "content" field (write/edit tools)
  const contentMatch = argsJson.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)/);
  if (contentMatch)
    return contentMatch[1].replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"');
  // Try "command" field (bash tool)
  const cmdMatch = argsJson.match(/"command"\s*:\s*"((?:[^"\\]|\\.)*)/);
  if (cmdMatch) return cmdMatch[1];
  // Fallback: raw accumulated JSON
  return argsJson;
}

export function isDiffContent(text: string): boolean {
  const lines = text.split("\n");
  if (lines.length < 2) return false;
  const changed = lines.filter((l) => /^[+-]\s*\d/.test(l));
  if (changed.length >= 1) return true;
  const hunks = lines.filter((l) => l.startsWith("@@"));
  return hunks.length > 0;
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
