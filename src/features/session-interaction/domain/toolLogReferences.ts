import { hasLogSuffix } from "../../../shared/logTail";
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
import { WORKSPACE_SCRATCH_DIR } from "../../../shared/workspaceScratch";

export type ToolLogReference = { start: number; end: number; target?: string; reason?: string };

type Mode = "input" | "output";
type Values = Record<string, string>;
type VariablePart = { name: string; fallback?: string; raw?: string };
type Part = { literal: string } | VariablePart;
type Token = {
  start: number;
  end: number;
  parts: Part[];
  display: string;
  quoted: boolean;
  spaced: boolean;
  url: boolean;
  glob: boolean;
};
type Verdict = "path" | "skip" | "rescan" | "diagnostic";
type ContextEvent = { at: number; name?: string; raw: string };
type Context = {
  text: string;
  mode: Mode;
  origin?: ToolLogOrigin;
  recorded: Values;
  values: Values;
  cwd?: string;
};

const MAX_SCAN = 64 * 1024;
const MAX_REFERENCES = 128;
const MAX_SEGMENT = 4096;
const MAX_WORD = 8192;
const UNRESOLVED_REASON = "Can't tell which file this is: its path is set while the command runs.";
const PATH_NAMES =
  /^(?:PIVAN_(?:WORKSPACE_ROOT|TASK_PATH|TASK_SCRATCH|EPIC_PATH|REPO_PATH|REPOSITORIES_ROOT|WORKTREE_ROOT|SOURCE_WORKTREE|EPIC_ID|REPO_NAME)|PIVAN_SOURCE_REPO_[0-9]+_WORKTREE)$/;
const BREAKS = new Set([
  '"',
  "'",
  "`",
  "<",
  ">",
  ";",
  "|",
  "&",
  "(",
  ")",
  "{",
  "}",
  "=",
  ",",
  "[",
  "]",
]);
const SOURCE_CHECKOUT = /(?:^|\/)source-(?:worktrees?|allocations)(?:\/|$)/;
const ASSIGNMENT = /(?<![^\s;&|(){}`])([A-Za-z_][A-Za-z0-9_]*)=/g;
const DIRECTORY_CHANGE = /(?<![^\s;&|(){}])cd(?=[ \t]|$|[;&|)\n])/g;
const LOOP_VARIABLE =
  /(?<![^\s;&|(){}])(?:for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in|read(?:\s+-[A-Za-z]+(?:\s+\S+)?)*\s+([A-Za-z_][A-Za-z0-9_]*))\b/g;
const SCRATCH_CALL = /^"?\$\(\s*pivan-harness\s+task-scratch\s+path\s+([^()`]*?)\s*\)"?$/;

const isSpace = (char: string | undefined) => char !== undefined && /\s/.test(char);
const UNKNOWN = "\u0000";
const has = (values: Values, name: string) =>
  Object.prototype.hasOwnProperty.call(values, name) && values[name] !== "";

function readVariable(text: string, i: number): { part: VariablePart; length: number } | undefined {
  const slice = text.slice(i, i + 600);
  const braced = slice.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?])([^}\n]*))?\}/);
  if (braced) {
    const fallback = braced[2]?.endsWith("-") ? braced[3] : undefined;
    return { part: { name: braced[1], fallback }, length: braced[0].length };
  }
  const plain = slice.match(/^\$([A-Za-z_][A-Za-z0-9_]*)/);
  if (plain) return { part: { name: plain[1] }, length: plain[0].length };
  const special = slice.match(/^\$(?:[0-9?#@!*$-]|\{[^}\n]{1,200}\})/);
  return special ? { part: { name: "" }, length: special[0].length } : undefined;
}

function hasExtension(path: string): boolean {
  if (path.endsWith("/")) return false;
  const basename = path.slice(path.lastIndexOf("/") + 1);
  const dot = basename.lastIndexOf(".");
  return dot > 0 && dot < basename.length - 1 && !/\s/.test(basename.slice(dot + 1));
}

function isDiagnosticReference(path: string): boolean {
  return /:\d+(?=:|$|[.,;)]+$)/.test(path);
}

class TokenReader {
  parts: Part[] = [];
  display = "";
  literal = "";
  spaced = false;
  url = false;
  glob = false;

  constructor(
    private readonly text: string,
    private readonly limit: number,
    private readonly escapes: boolean,
  ) {}

  private flush() {
    if (this.literal) this.parts.push({ literal: this.literal });
    this.literal = "";
  }

  private addText(value: string) {
    this.literal += value;
    this.display += value;
  }

  private addVariable(i: number, singleQuoted: boolean): number | undefined {
    const variable = readVariable(this.text, i);
    if (!variable) return undefined;
    const raw = this.text.slice(i, i + variable.length);
    this.flush();
    this.parts.push(singleQuoted ? { ...variable.part, raw } : variable.part);
    this.display += raw;
    return i + variable.length;
  }

  private quoted(i: number, midWord: boolean): number | undefined {
    const quote = this.text[i];
    const pathSoFar = this.display.includes("/") || (!this.literal && this.parts.length > 0);
    if (midWord && (!pathSoFar || isSpace(this.text[i + 1]))) return undefined;
    const saved = { parts: [...this.parts], display: this.display, literal: this.literal };
    const flags = { spaced: this.spaced };
    let j = i + 1;
    while (j < this.limit && j - i <= MAX_SEGMENT) {
      const char = this.text[j];
      if (char === quote)
        return midWord && !/^["'\w./-]/.test(this.text[j + 1] ?? "") ? undefined : j + 1;
      if (char === "\n" || char === "`" || (char === "$" && this.text[j + 1] === "(")) break;
      if (midWord && /[,;:|&<>(){}[\]=]/.test(char)) break;
      if (char === "\\" && !this.escapes) break;
      if (char === "\\" && quote === '"' && j + 1 < this.limit) {
        this.addText(this.text[j + 1]);
        j += 2;
        continue;
      }
      const next = char === "$" ? this.addVariable(j, quote === "'") : undefined;
      if (next !== undefined) {
        j = next;
        continue;
      }
      if (isSpace(char)) this.spaced = true;
      this.addText(char);
      j++;
    }
    Object.assign(this, saved, flags);
    return undefined;
  }

  private unquoted(i: number): number | undefined {
    const char = this.text[i];
    if (char === "\\" && !this.escapes) return undefined;
    if (char === "\\") {
      const next = this.text[i + 1];
      if (i + 1 >= this.limit || next === "\n") return undefined;
      this.addText(next);
      return i + 2;
    }
    if (char === "$") return this.addVariable(i, false);
    if (isSpace(char) || BREAKS.has(char)) return undefined;
    if (char === "*" || char === "?") this.glob = true;
    if (char === ":") {
      if (this.text.startsWith("//", i + 1)) this.url = true;
      else if (hasExtension(this.display)) return undefined;
    }
    this.addText(char);
    return i + 1;
  }

  private continuesAfterQuote(char: string): boolean {
    return /["'$/]/.test(char) || (!hasExtension(this.display) && /[\w.-]/.test(char));
  }

  read(start: number): Token {
    let i = start;
    let lastUnquoted = false;
    while (i < this.limit) {
      const char = this.text[i];
      const isQuote = char === '"' || char === "'";
      if (!lastUnquoted && i > start && !this.continuesAfterQuote(char)) break;
      const next = isQuote ? this.quoted(i, i > start) : this.unquoted(i);
      if (next === undefined) break;
      lastUnquoted = !isQuote;
      i = next;
    }
    while (lastUnquoted && /[.:]$/.test(this.literal) && this.text[i - 2] !== "\\") {
      this.literal = this.literal.slice(0, -1);
      this.display = this.display.slice(0, -1);
      i--;
    }
    this.flush();
    return {
      start,
      end: i,
      parts: this.parts,
      display: this.display,
      quoted: this.text[start] === '"' || this.text[start] === "'",
      spaced: this.spaced,
      url: this.url,
      glob: this.glob,
    };
  }
}

function startsWord(text: string, i: number): boolean {
  const char = text[i];
  const previous = text[i - 1];
  if (isSpace(char) || (BREAKS.has(char) && char !== '"' && char !== "'")) return false;
  return previous === undefined || isSpace(previous) || BREAKS.has(previous) || previous === ":";
}

function relativeLiteral(token: Token): string | undefined {
  const first = token.parts[0];
  return first && "literal" in first && !first.literal.startsWith("/") ? first.literal : undefined;
}

function pathShaped(token: Token, text: string, mode: Mode): boolean {
  const first = token.parts[0];
  if (!first) return false;
  if ("name" in first) return true;
  if (first.literal.startsWith("//")) return false;
  if (first.literal.startsWith("/")) return !/[)}\]]/.test(text[token.start - 1] ?? "");
  if (!/^[\p{L}\p{N}_.]/u.test(first.literal) || /[=:%]/.test(token.display)) return false;
  const destination = mode === "input" && isDestination(text, token.start);
  if (token.quoted && !destination && /[\s()"'`,;|&<>{}[\]]/.test(token.display)) return false;
  return token.display.includes("/") || (mode === "input" && text[token.end] !== "(");
}

function judge(token: Token, text: string, mode: Mode): Verdict {
  if (!token.display) return "skip";
  if (!pathShaped(token, text, mode)) return token.quoted ? "rescan" : "skip";
  const basename = token.display.slice(token.display.lastIndexOf("/") + 1);
  const prose = /\.[A-Za-z0-9]{1,8}\s/.test(basename);
  if (token.quoted && token.spaced && (prose || !hasExtension(token.display))) return "rescan";
  if (isDiagnosticReference(token.display) || /^:\d/.test(text.slice(token.end, token.end + 2)))
    return "diagnostic";
  return token.url || token.glob ? "skip" : "path";
}

function scanTokens(text: string, limit: number, mode: Mode): Token[] {
  const result: Token[] = [];
  let i = 0;
  while (i < limit) {
    if (!startsWord(text, i)) {
      i++;
      continue;
    }
    const token = new TokenReader(text, limit, mode === "input").read(i);
    const verdict = judge(token, text, mode);
    if (verdict === "path") result.push(token);
    if (verdict === "rescan") i = token.start + 1;
    else if (verdict === "diagnostic") {
      i = token.end;
      const position = mode === "output" && !token.quoted && text.slice(i).match(/^(?::\d+)+:?/);
      if (position) i += position[0].length;
      else while (i < limit && !isSpace(text[i])) i++;
    } else i = Math.max(token.end, i + 1);
  }
  return result;
}

function readWordEnd(text: string, start: number, limit: number): number {
  const end = Math.min(limit, start + MAX_WORD);
  let depth = 0;
  let quote = "";
  let i = start;
  for (; i < end; i++) {
    const char = text[i];
    const opens = char === "$" && text[i + 1] === "(";
    if (char === "\\") i++;
    else if (depth > 0) depth += char === "(" ? 1 : char === ")" ? -1 : 0;
    else if (opens && quote !== "'") {
      depth = 1;
      i++;
    } else if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (isSpace(char) || ";&|<>()`".includes(char)) break;
  }
  return Math.min(i, end);
}

function wordParts(raw: string): Part[] | undefined {
  if (/\$\(|`/.test(raw)) return undefined;
  const parts: Part[] = [];
  let literal = "";
  for (let i = 0; i < raw.length;) {
    const char = raw[i];
    const variable = char === "$" ? readVariable(raw, i) : undefined;
    if (variable) {
      if (literal) parts.push({ literal });
      literal = "";
      parts.push(variable.part);
      i += variable.length;
    } else if (char === "\\") {
      literal += raw[i + 1] ?? "";
      i += 2;
    } else {
      if (char !== '"' && char !== "'") literal += char;
      i++;
    }
  }
  if (literal) parts.push({ literal });
  return parts;
}

function expandParts(parts: Part[], values: Values): string | undefined {
  let result = "";
  for (const part of parts) {
    if ("literal" in part) {
      result += part.literal;
      continue;
    }
    if (values[part.name] === UNKNOWN) return undefined;
    const value = has(values, part.name)
      ? values[part.name]
      : part.fallback !== undefined
        ? expandText(part.fallback, values)
        : result.startsWith("/")
          ? part.raw
          : undefined;
    if (value === undefined) return undefined;
    result += value;
  }
  return result;
}

function expandText(raw: string, values: Values): string | undefined {
  const parts = wordParts(raw);
  return parts && expandParts(parts, values);
}

function normalize(path: string): string | undefined {
  if (!path.startsWith("/") || Array.from(path).some((char) => char.charCodeAt(0) < 32))
    return undefined;
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") return undefined;
    if (part && part !== ".") parts.push(part);
  }
  return "/" + parts.join("/");
}

function scratchValue(raw: string, values: Values, recorded: Values): string | undefined {
  const call = raw.match(SCRATCH_CALL);
  const scratch = recorded.PIVAN_TASK_SCRATCH;
  if (!call || !scratch || !recorded.PIVAN_TASK_PATH) return undefined;
  const args = call[1].match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  let task: string | undefined;
  let category = "";
  for (let i = 0; i < args.length; i++) {
    const option = args[i].match(/^--category(?:=(.*))?$/);
    if (option) category = option[1] ?? args[++i] ?? "";
    else if (args[i] === "--create") continue;
    else if (task === undefined && !args[i].startsWith("-")) task = expandText(args[i], values);
    else return undefined;
  }
  const sameTask = task?.replace(/\/+$/, "") === recorded.PIVAN_TASK_PATH.replace(/\/+$/, "");
  if (!sameTask || !["", "evidence", "disposable"].includes(category)) return undefined;
  return category ? `${scratch}/${category}` : scratch;
}

function previousSignificant(text: string, index: number): number {
  let j = index - 1;
  while (j >= 0 && (text[j] === " " || text[j] === "\t")) j--;
  return j;
}

function atCommandStart(text: string, index: number): boolean {
  const j = previousSignificant(text, index);
  if (j < 0 || ";&|({\n".includes(text[j])) return true;
  return /(?:^|\s)(?:then|do|else|time)$/.test(text.slice(Math.max(0, j - 5), j + 1));
}

function quoteTracker(text: string) {
  let quote = "";
  let i = 0;
  return (index: number): boolean => {
    for (; i < index; i++) {
      const char = text[i];
      if (char === "\n") quote = "";
      else if (char === "\\" && quote !== "'") i++;
      else if (quote) quote = char === quote ? "" : quote;
      else if (char === '"' || char === "'") quote = char;
    }
    return quote !== "";
  };
}

function contextEvents(text: string, limit: number): ContextEvent[] {
  const scanned = text.slice(0, limit);
  const events: ContextEvent[] = [];
  const insideQuotes = quoteTracker(text);
  for (const match of scanned.matchAll(ASSIGNMENT)) {
    if (insideQuotes(match.index ?? 0)) continue;
    const start = (match.index ?? 0) + match[0].length;
    const end = readWordEnd(text, start, limit);
    events.push({ at: end, name: match[1], raw: text.slice(start, end) });
  }
  for (const match of scanned.matchAll(LOOP_VARIABLE))
    events.push({
      at: (match.index ?? 0) + match[0].length,
      name: match[1] ?? match[2],
      raw: "$(",
    });
  for (const match of scanned.matchAll(DIRECTORY_CHANGE)) {
    const index = match.index ?? 0;
    if (!atCommandStart(text, index)) continue;
    let start = index + 2;
    while (start < limit && (text[start] === " " || text[start] === "\t")) start++;
    const end = readWordEnd(text, start, limit);
    events.push({ at: end, raw: text.slice(start, end) });
  }
  return events.sort((a, b) => a.at - b.at);
}

function applyEvent(event: ContextEvent, context: Context) {
  if (event.name !== undefined) {
    const value =
      scratchValue(event.raw, context.values, context.recorded) ??
      expandText(event.raw, context.values);
    context.values[event.name] = value || UNKNOWN;
    return;
  }
  const value = event.raw.startsWith("-") ? undefined : expandText(event.raw, context.values);
  const base = value?.startsWith("/") ? value : value && context.cwd && `${context.cwd}/${value}`;
  context.cwd = base ? normalize(base) : undefined;
}

function absolutePath(path: string, context: Context): string | undefined {
  if (path.startsWith("/")) return path;
  const root = context.origin?.workspaceRoot;
  if (context.mode === "output" && root && path.startsWith(`${WORKSPACE_SCRATCH_DIR}/`))
    return `${root}/${path}`;
  return context.cwd ? `${context.cwd}/${path}` : undefined;
}

function translateAlias(path: string, aliases: Record<string, string> | undefined) {
  for (const [alias, physical] of Object.entries(aliases ?? {}).sort(
    ([a], [b]) => b.length - a.length,
  )) {
    if (path === alias || path.startsWith(`${alias}/`))
      return { target: normalize(physical + path.slice(alias.length)), aliased: true };
  }
  return { target: path, aliased: false };
}

function isTeeOperand(text: string, start: number): boolean {
  let j = start - 1;
  const floor = Math.max(0, start - 512);
  while (j >= floor && !"|;&\n(".includes(text[j])) j--;
  return /^\s*tee(?:\s|$)/.test(text.slice(j + 1, start));
}

function isDestination(text: string, start: number): boolean {
  return text[previousSignificant(text, start)] === ">" || isTeeOperand(text, start);
}

function keepsAnyExtension(token: Token, context: Context): boolean {
  const { text, mode } = context;
  if (mode === "input") return isDestination(text, token.start);
  const first = token.parts[0];
  return "name" in first
    ? first.name.startsWith("PIVAN_")
    : !relativeLiteral(token) || /^\.\.?\//.test(first.literal);
}

function inScope(token: Token, path: string, aliased: boolean, context: Context): boolean {
  if (hasLogSuffix(path) || keepsAnyExtension(token, context)) return true;
  const root = context.origin && `${context.origin.workspaceRoot}/${WORKSPACE_SCRATCH_DIR}/`;
  return (
    !!root && path.startsWith(root) && !aliased && !SOURCE_CHECKOUT.test(path.slice(root.length))
  );
}

function reference(token: Token, context: Context): ToolLogReference | undefined {
  const unresolved = { start: token.start, end: token.end, reason: UNRESOLVED_REASON };
  const expanded = expandParts(token.parts, context.values);
  if (expanded === undefined) return hasLogSuffix(token.display) ? unresolved : undefined;
  if (isDiagnosticReference(expanded) || !hasExtension(expanded)) return undefined;
  const log = hasLogSuffix(expanded);
  const bare = relativeLiteral(token) !== undefined && !token.display.includes("/");
  if (bare && !log && !/\.(?=[\w-]*[A-Za-z])[\w-]{1,6}$/.test(expanded)) return undefined;
  if (!keepsAnyExtension(token, context) && /[*?…]/.test(expanded)) return undefined;
  const absolute = absolutePath(expanded, context);
  if (absolute === undefined) return log ? unresolved : undefined;
  const lexical = normalize(absolute);
  if (!lexical) return undefined;
  const { target, aliased } = translateAlias(lexical, context.origin?.pathAliases);
  if (!target || !inScope(token, lexical, aliased, context)) return undefined;
  return { start: token.start, end: token.end, target };
}

export function toolLogReferences(
  text: string,
  mode: Mode,
  origin?: ToolLogOrigin,
  streaming = false,
): ToolLogReference[] {
  const limit = Math.min(text.length, MAX_SCAN);
  const recorded = Object.fromEntries(
    Object.entries(origin?.values ?? {}).filter(([name]) => PATH_NAMES.test(name)),
  );
  const context: Context = {
    text,
    mode,
    origin,
    recorded,
    values: { ...recorded },
    cwd: origin?.cwd,
  };
  const events = mode === "input" && origin ? contextEvents(text, limit) : [];
  const result: ToolLogReference[] = [];
  let next = 0;
  for (const token of scanTokens(text, limit, mode)) {
    if (result.length >= MAX_REFERENCES) break;
    while (next < events.length && events[next].at <= token.start)
      applyEvent(events[next++], context);
    const cut = token.end === limit && text.length > limit && !isSpace(text[limit]);
    if (cut || (streaming && token.end === text.length)) continue;
    const found = reference(token, context);
    if (found) result.push(found);
  }
  return result;
}
