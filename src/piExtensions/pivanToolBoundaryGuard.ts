type ToolCallEvent = {
  toolName: string;
  input: unknown;
};

export type AllowedRoots = {
  workspaceRoot?: string;
  repositoriesRoot?: string;
  worktreeRoot?: string;
  home?: string;
};

export type BoundaryDecision =
  | { action: "allow" }
  | { action: "block"; reason: string; matchedRoot: string };

type PiLikeApi = {
  on(
    eventName: "tool_call",
    handler: (
      event: ToolCallEvent,
      ctx: { cwd?: string; ui?: { notify?: (message: string, level?: string) => void } },
    ) => unknown,
  ): void;
};

const FILESYSTEM_TOOLS = new Set(["bash", "read", "grep", "find", "ls", "write", "edit"]);
const PRIVACY_ROOT_NAMES = new Set([
  "Mail",
  "Messages",
  "Photos",
  "Photo Booth Library",
  "Calendars",
  "Contacts",
  "Safari",
  "Containers",
  "Group Containers",
  "Mobile Documents",
]);
const SCRIPT_HOME_PATTERNS = [
  { pattern: /\bPath\.home\s*\(/, label: "Path.home()" },
  { pattern: /\bos\.path\.expanduser\s*\(/, label: "os.path.expanduser" },
  { pattern: /\bprocess\.env\.HOME\b/, label: "process.env.HOME" },
  { pattern: /\bDeno\.env\.get\s*\(\s*["']HOME["']\s*\)/, label: "Deno.env.get(HOME)" },
];
const MACOS_SPACED_PATH_SEGMENTS = [
  "Application Support",
  "Group Containers",
  "Mobile Documents",
  "Photo Booth Library",
];
const MACOS_SPACED_PATH_PATTERN = MACOS_SPACED_PATH_SEGMENTS.map(escapeRegExp).join("|");
const PIVAN_REPOSITORIES_ROOT_DEFAULT_PATTERN = new RegExp(
  String.raw`\$\{PIVAN_REPOSITORIES_ROOT:-(?:~|\$HOME|\$\{HOME\})/Library/Application Support/com\.pivan\.app/repositories\}(?:/[^/\s'"\`;|&)]+)*`,
  "g",
);
const PIVAN_REPOSITORIES_ROOT_DEFAULT_PREFIX =
  /^\$\{PIVAN_REPOSITORIES_ROOT:-(?:~|\$HOME|\$\{HOME\})\/Library\/Application Support\/com\.pivan\.app\/repositories\}(?=\/|$)/;
const EMBEDDED_BASH_PATH_PATTERN = new RegExp(
  String.raw`(?:~|\$HOME|\$\{HOME\}|/Users)(?:(?:/(?:${MACOS_SPACED_PATH_PATTERN})(?=/|$|[\s,.;)]))|(?:/[^/\s'"\`;|&)]+))*`,
  "g",
);

export function resolveAllowedRoots(ctx: { cwd?: string } = {}): AllowedRoots {
  const home = process.env.HOME ? normalizePath(process.env.HOME) : undefined;
  const workspaceRoot = normalizePath(process.env.PIVAN_WORKSPACE_ROOT || ctx.cwd || "");
  const repositoriesRoot = normalizePath(
    process.env.PIVAN_REPOSITORIES_ROOT ||
      (home ? `${home}/Library/Application Support/com.pivan.app/repositories` : ""),
  );
  const worktreeRoot = normalizePath(
    process.env.PIVAN_WORKTREE_ROOT ||
      (home ? `${home}/Library/Application Support/com.pivan.app/worktrees` : ""),
  );

  return {
    workspaceRoot: workspaceRoot || undefined,
    repositoriesRoot: repositoriesRoot || undefined,
    worktreeRoot: worktreeRoot || undefined,
    home,
  };
}

export function decideToolCall(
  toolName: string,
  input: unknown,
  roots: AllowedRoots,
): BoundaryDecision {
  if (!FILESYSTEM_TOOLS.has(toolName)) return { action: "allow" };

  if (toolName === "bash") {
    return decideBashCommand(readStringProperty(input, "command"), roots);
  }

  for (const candidate of extractPathCandidates(toolName, input)) {
    const decision = decidePathCandidate(candidate, roots);
    if (decision.action === "block") return decision;
  }

  return { action: "allow" };
}

export function extractPathCandidates(toolName: string, input: unknown): string[] {
  if (toolName === "bash") return extractBashPathCandidates(readStringProperty(input, "command"));

  const candidates: string[] = [];
  collectPathLikeStrings(input, candidates);
  return unique(candidates);
}

export function decideBashCommand(command: string, roots: AllowedRoots): BoundaryDecision {
  if (!command) return { action: "allow" };

  for (const { pattern, label } of SCRIPT_HOME_PATTERNS) {
    if (pattern.test(command)) return block(label);
  }

  if (/\b(?:find|rg|grep|ls)\b[^\n;|&]*?(?:^|\s)\/(?:\s|$)/.test(command)) return block("/");

  for (const candidate of extractBashPathCandidates(command)) {
    const decision = decidePathCandidate(candidate, roots);
    if (decision.action === "block") return decision;
  }

  return { action: "allow" };
}

function decidePathCandidate(candidate: string, roots: AllowedRoots): BoundaryDecision {
  const normalized = normalizeCandidatePath(candidate, roots);
  if (!normalized.path) return { action: "allow" };

  const path = normalized.path;
  if (isAllowedExactRoot(path, roots)) return { action: "allow" };

  const blockedRoot = classifyBlockedRoot(path, normalized.label, roots);
  if (blockedRoot) return block(blockedRoot);

  return { action: "allow" };
}

export function normalizeCandidatePath(
  candidate: string,
  roots: AllowedRoots,
): { path?: string; label: string } {
  const label = redactCandidate(candidate);
  let value = candidate.trim();
  if (!value) return { label };

  value = value.replace(/^@/, "");
  value = value.replace(/^['"]|['"]$/g, "");
  value = value.replace(/\\ /g, " ");
  value = value.replace(/\/$/, "");

  if (roots.repositoriesRoot) {
    value = value.replace(PIVAN_REPOSITORIES_ROOT_DEFAULT_PREFIX, roots.repositoriesRoot);
  }

  const home = roots.home;
  if (home) {
    value = value.replace(/^~(?=\/|$)/, home);
    value = value.replace(/^\$HOME(?=\/|$)/, home);
    value = value.replace(/^\$\{HOME\}(?=\/|$)/, home);
  }

  return { path: normalizePath(value), label };
}

function classifyBlockedRoot(path: string, label: string, roots: AllowedRoots): string | undefined {
  const home = roots.home;
  const userRoot = home ? parentDir(home) : undefined;

  if (path === "/") return labelFor(path, label);
  if (path === "/Users") return "/Users";
  if (home && path === home) return labelFor(path, label);
  if (userRoot && path === userRoot) return labelFor(path, label);

  if (home) {
    const library = `${home}/Library`;
    const applicationSupport = `${library}/Application Support`;
    if (path === library || isPathInside(path, library)) {
      if (isAllowedExactRoot(path, roots)) return undefined;
      const blockedPrivacy = classifyLibraryPrivacyRoot(path, library);
      if (blockedPrivacy)
        return label.includes("~") || label.includes("$HOME") ? label : blockedPrivacy;
      if (path === applicationSupport || isPathInside(path, applicationSupport))
        return labelFor(applicationSupport, label);
      return labelFor(library, label);
    }
  }

  if (/^\/Users\/[^/]+\/Library(?:\/|$)/.test(path))
    return labelFor(path.split("/").slice(0, 4).join("/"), label);
  return undefined;
}

function classifyLibraryPrivacyRoot(path: string, library: string): string | undefined {
  const relative = relativeSegments(path, library);
  const first = relative[0];
  if (!first) return library;
  if (PRIVACY_ROOT_NAMES.has(first)) return `${library}/${first}`;
  if (first === "Application Support") return `${library}/Application Support`;
  return library;
}

function isAllowedExactRoot(path: string, roots: AllowedRoots): boolean {
  if (
    roots.workspaceRoot &&
    (path === roots.workspaceRoot || isPathInside(path, roots.workspaceRoot))
  )
    return true;

  if (roots.repositoriesRoot && isConcreteChildOrInside(path, roots.repositoriesRoot, 1))
    return true;
  if (roots.worktreeRoot && isConcreteChildOrInside(path, roots.worktreeRoot, 2)) return true;

  return false;
}

function isConcreteChildOrInside(path: string, root: string, minimumSegments: number): boolean {
  if (!(path === root || isPathInside(path, root))) return false;
  return relativeSegments(path, root).filter(Boolean).length >= minimumSegments;
}

function extractBashPathCandidates(command: string): string[] {
  const normalizedCommand = command.replace(/\\ /g, " ");
  const candidates: string[] = [];
  const grepLikeSearchPatternSpans = findGrepLikeSearchPatternQuoteSpans(normalizedCommand);
  const commandWithoutQuotedText = normalizedCommand.replace(
    /(["'])(.*?)\1/gs,
    (full: string, _quote: string, body: string, offset: number) => {
      if (!isInsideSpan(offset, offset + full.length, grepLikeSearchPatternSpans)) {
        const pivanDefaults = extractAndScrubPivanRepoRootDefaultCandidates(body);
        candidates.push(...pivanDefaults.candidates);
        candidates.push(...extractEmbeddedBashPathCandidates(pivanDefaults.scrubbed));
      }
      return " ".repeat(full.length);
    },
  );
  const pivanDefaults = extractAndScrubPivanRepoRootDefaultCandidates(commandWithoutQuotedText);
  candidates.push(...pivanDefaults.candidates);
  const unquoted = extractAndScrubEmbeddedBashPathCandidates(pivanDefaults.scrubbed);
  candidates.push(...unquoted.candidates);

  const patterns = [
    /~(?:\/[A-Za-z0-9._+@%:,=-][^\s'"`;|&)]*)?/g,
    /\$HOME(?:\/[A-Za-z0-9._+@%:,=-][^\s'"`;|&)]*)?/g,
    /\$\{HOME\}(?:\/[A-Za-z0-9._+@%:,=-][^\s'"`;|&)]*)?/g,
    /\/Users(?:\/[A-Za-z0-9._+@%:,=-][^\s'"`;|&)]*)?/g,
  ];
  for (const pattern of patterns) {
    for (const match of unquoted.scrubbed.matchAll(pattern)) {
      if (match[0]) candidates.push(trimShellToken(match[0]));
    }
  }
  return unique(candidates);
}

function extractAndScrubEmbeddedBashPathCandidates(value: string): {
  candidates: string[];
  scrubbed: string;
} {
  return scrubSpans(value, extractEmbeddedBashPathSpans(value));
}

function extractAndScrubPivanRepoRootDefaultCandidates(value: string): {
  candidates: string[];
  scrubbed: string;
} {
  return scrubSpans(value, extractPivanRepoRootDefaultSpans(value));
}

function scrubSpans(
  value: string,
  spans: Array<{ candidate: string; start: number; end: number }>,
): { candidates: string[]; scrubbed: string } {
  if (spans.length === 0) return { candidates: [], scrubbed: value };

  let scrubbed = "";
  let offset = 0;
  for (const span of spans) {
    scrubbed += value.slice(offset, span.start);
    scrubbed += " ".repeat(span.end - span.start);
    offset = span.end;
  }
  scrubbed += value.slice(offset);

  return {
    candidates: spans.map((span) => span.candidate),
    scrubbed,
  };
}

function extractEmbeddedBashPathCandidates(value: string): string[] {
  return extractEmbeddedBashPathSpans(value).map((span) => span.candidate);
}

function extractEmbeddedBashPathSpans(value: string): Array<{
  candidate: string;
  start: number;
  end: number;
}> {
  return extractPatternSpans(value, EMBEDDED_BASH_PATH_PATTERN);
}

function extractPivanRepoRootDefaultSpans(value: string): Array<{
  candidate: string;
  start: number;
  end: number;
}> {
  return extractPatternSpans(value, PIVAN_REPOSITORIES_ROOT_DEFAULT_PATTERN);
}

function extractPatternSpans(
  value: string,
  pattern: RegExp,
): Array<{ candidate: string; start: number; end: number }> {
  const spans: Array<{ candidate: string; start: number; end: number }> = [];
  for (const match of value.matchAll(pattern)) {
    const raw = match[0];
    if (!raw) continue;
    const candidate = trimShellToken(raw);
    if (!candidate) continue;
    const start = match.index ?? 0;
    spans.push({ candidate, start, end: start + raw.length });
  }
  return spans;
}

function findGrepLikeSearchPatternQuoteSpans(
  command: string,
): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  for (const match of command.matchAll(/(?:^|[\s;|&])(?:rg|grep)(?=\s)/g)) {
    const commandStart = (match.index ?? 0) + match[0].length;
    const commandEnd = findCommandSegmentEnd(command, commandStart);
    const args = parseShellTokens(command, commandStart, commandEnd);
    let afterDoubleDash = false;
    for (const arg of args) {
      if (!afterDoubleDash && arg.text === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash && isGrepLikeOption(arg.text)) continue;
      if (arg.quoteSpan) spans.push(arg.quoteSpan);
      break;
    }
  }
  return spans;
}

function findCommandSegmentEnd(command: string, start: number): number {
  let quote: string | undefined;
  for (let index = start; index < command.length; index += 1) {
    const char = command[index];
    if (quote) {
      if (char === quote) quote = undefined;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "\n" || char === ";" || char === "|" || char === "&") return index;
  }
  return command.length;
}

type ShellToken = {
  text: string;
  quoteSpan?: { start: number; end: number };
};

function parseShellTokens(command: string, start: number, end: number): ShellToken[] {
  const tokens: ShellToken[] = [];
  let index = start;
  while (index < end) {
    while (index < end && /\s/.test(command[index] ?? "")) index += 1;
    if (index >= end) break;

    const quote = command[index];
    if (quote === "'" || quote === '"') {
      const quoteStart = index;
      index += 1;
      const bodyStart = index;
      while (index < end && command[index] !== quote) index += 1;
      const bodyEnd = index;
      if (index < end) index += 1;
      tokens.push({
        text: command.slice(bodyStart, bodyEnd),
        quoteSpan: { start: quoteStart, end: index },
      });
      continue;
    }

    const tokenStart = index;
    while (index < end && !/\s/.test(command[index] ?? "")) index += 1;
    tokens.push({ text: command.slice(tokenStart, index) });
  }
  return tokens;
}

function isGrepLikeOption(value: string): boolean {
  return value.startsWith("-") && value !== "-";
}

function isInsideSpan(
  start: number,
  end: number,
  spans: Array<{ start: number; end: number }>,
): boolean {
  return spans.some((span) => start >= span.start && end <= span.end);
}

function collectPathLikeStrings(value: unknown, candidates: string[]) {
  if (typeof value === "string") {
    if (looksPathLike(value)) candidates.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectPathLikeStrings(item, candidates);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const item of Object.values(value)) collectPathLikeStrings(item, candidates);
}

function looksPathLike(value: string): boolean {
  return /^(?:~|\$HOME|\$\{HOME\}|\/Users(?:\/|$)|\/|@?\.\/|@?\.\.\/)/.test(value.trim());
}

function readStringProperty(input: unknown, key: string): string {
  if (!input || typeof input !== "object") return "";
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizePath(value: string): string {
  if (!value) return "";
  let normalized = value.replace(/\\/g, "/").replace(/\/+/g, "/");
  if (normalized.length > 1) normalized = normalized.replace(/\/+$/, "");
  return normalized;
}

function parentDir(value: string): string {
  const index = value.lastIndexOf("/");
  return index <= 0 ? "/" : value.slice(0, index);
}

function isPathInside(path: string, root: string): boolean {
  return path.startsWith(`${root}/`);
}

function relativeSegments(path: string, root: string): string[] {
  if (path === root) return [];
  if (!isPathInside(path, root)) return [];
  return path.slice(root.length + 1).split("/");
}

function trimShellToken(value: string): string {
  return value.replace(/[),.;]+$/g, "");
}

function redactCandidate(candidate: string): string {
  const trimmed = candidate.trim().replace(/\\ /g, " ");
  if (trimmed.startsWith("${HOME}")) return "${HOME}";
  if (trimmed.startsWith("$HOME")) return "$HOME";
  if (trimmed.startsWith("~")) return "~";
  if (trimmed === "/" || trimmed.startsWith("/Users")) {
    const parts = trimmed.split("/").filter(Boolean);
    if (parts.length <= 2) return `/${parts.join("/")}`;
    if (parts[0] === "Users" && parts[2] === "Library" && parts[3])
      return `/Users/<user>/Library/${parts[3]}`;
    if (parts[0] === "Users" && parts[2] === "Library") return "/Users/<user>/Library";
    return parts[0] === "Users" ? "/Users/<user>" : trimmed.slice(0, 80);
  }
  return trimmed.slice(0, 80);
}

function labelFor(path: string, label: string): string {
  if (label === "~" || label === "$HOME" || label === "${HOME}") return label;
  if (path.includes("/Library/Application Support")) return "~/Library/Application Support";
  if (path.includes("/Library")) return "~/Library";
  return label;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function block(matchedRoot: string): BoundaryDecision {
  return {
    action: "block",
    matchedRoot,
    reason: `Blocked by Pivan tool boundary: this tool call targets a broad or macOS app-data/privacy root (${matchedRoot}). Retry using an exact selected workspace, repository, or task-worktree path from task state, repos.md, or pivan-harness task-worktree output.`,
  };
}

export default function pivanToolBoundaryGuard(pi: PiLikeApi) {
  pi.on("tool_call", (event, ctx) => {
    const roots = resolveAllowedRoots({ cwd: ctx.cwd });
    const decision = decideToolCall(event.toolName, event.input, roots);
    if (decision.action === "allow") return undefined;

    ctx.ui?.notify?.(
      `Pivan tool boundary blocked ${event.toolName}: ${decision.matchedRoot}`,
      "warning",
    );
    return { block: true, reason: decision.reason };
  });
}
