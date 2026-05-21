// ── piCommandRouter — maps /slash commands to RPC actions ──

export type PiCommandAction =
  | { type: "rpc"; json: string }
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
      return { type: "rpc+dispatch", json: JSON.stringify({ type: "compact" }), dispatchText: text };
    case "new": case "new-session":
      return { type: "rpc", json: JSON.stringify({ type: "new_session" }) };
    case "fork":
      return { type: "rpc", json: JSON.stringify({ type: "get_session_tree" }) };
    case "tree":
      return { type: "error", message: "/tree is not supported in GUI mode. Use /rewind or /fork to browse session entries." };
    case "clone":
      return { type: "error", message: "/clone is only supported in CLI mode." };
    case "resume":
      return { type: "rpc", json: JSON.stringify({ type: "list_sessions" }) };
    case "settings":
      return { type: "show-settings" };
    case "reload":
      return { type: "error", message: "/reload is not supported. Close and reopen the Pi tab to reload extensions." };
    case "session":
      return { type: "rpc", json: JSON.stringify({ type: "session_info" }) };
    case "name": {
      const newName = text.slice(5).trim();
      if (newName && onRename) return { type: "rename", name: newName };
      return { type: "ignore" };
    }
    case "login": case "logout":
      return { type: "error", message: `/${cmd} is only supported in CLI mode. Manage auths via the terminal.` };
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
      else { origLines.push(text); modLines.push(text); }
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

export function isDiffContent(text: string): boolean {
  const lines = text.split("\n");
  if (lines.length < 2) return false;
  const changed = lines.filter((l) => /^[+-]\s*\d/.test(l));
  if (changed.length >= 1) return true;
  const hunks = lines.filter((l) => l.startsWith("@@"));
  return hunks.length > 0;
}
