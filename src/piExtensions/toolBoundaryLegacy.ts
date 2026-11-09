// Current legacy comparator (T0214); descended from b60c85b4, not a frozen replay baseline.
// Explicit roots only at decision entry;
// filesystem observations and parser modes belong to separate runtime modules.
export type AllowedRoots = {
  workspaceRoot?: string;
  repositoriesRoot?: string;
  worktreeRoot?: string;
  bundledSkillsRoot?: string;
  // Only the runtime's verified native startup context may supply this binding.
  taskPath?: string;
  home?: string;
};

export type BoundaryDecision =
  { action: "allow" } | { action: "block"; reason: string; matchedRoot: string };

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
    bundledSkillsRoot: normalizePath(process.env.PIVAN_BUILTIN_SKILLS_ROOT || "") || undefined,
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
    const decision = decidePathCandidate(
      candidate,
      roots,
      ["read", "grep", "find", "ls"].includes(toolName),
    );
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

  const rootCheckCommand = scrubTextSpans(command, findStaticSearchPatternSpans(command));
  const broadSearchRoot =
    /\b(?:find|rg|grep|ls)\b[^\n;|&]*?(?:^|\s)(?:\/|["']\/["'])(?=\s|[;|&]|$)/;
  if (broadSearchRoot.test(rootCheckCommand)) return block("/");

  for (const candidate of extractBashPathCandidates(command, roots)) {
    const decision = decidePathCandidate(candidate, roots);
    if (decision.action === "block") return decision;
  }

  return { action: "allow" };
}

function decidePathCandidate(
  candidate: string,
  roots: AllowedRoots,
  allowBundledRead = false,
): BoundaryDecision {
  const normalized = normalizeCandidatePath(candidate, roots);
  if (!normalized.path) return { action: "allow" };

  const path = normalized.path;
  if (
    allowBundledRead &&
    roots.bundledSkillsRoot?.startsWith("/") &&
    !path.split("/").some((part) => part === "." || part === "..") &&
    !roots.bundledSkillsRoot.split("/").some((part) => part === "." || part === "..") &&
    (path === roots.bundledSkillsRoot || isPathInside(path, roots.bundledSkillsRoot))
  )
    return { action: "allow" };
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

function extractBashPathCandidates(command: string, roots: AllowedRoots = {}): string[] {
  const withRootBinding = normalizeScopedRepositoryRootBinding(command);
  const normalizedCommand = scrubTextSpans(withRootBinding, [
    ...findPrintfDisplaySpans(withRootBinding),
    ...findAwkMatchOperatorSpans(withRootBinding),
    ...findTraceDurationSpans(withRootBinding, roots),
    ...findBundledReaderSpans(withRootBinding, roots),
  ]).replace(/\\ /g, " ");
  const candidates: string[] = [];
  const grepLikeSearchPatternSpans = findGrepLikeSearchPatternSpans(normalizedCommand);
  const commandWithoutGrepLikePatterns = scrubTextSpans(
    normalizedCommand,
    grepLikeSearchPatternSpans,
  );
  const commandWithoutQuotedText = commandWithoutGrepLikePatterns.replace(
    /(["'])(.*?)\1/gs,
    (full: string, _quote: string, body: string) => {
      const pivanDefaults = extractAndScrubPivanRepoRootDefaultCandidates(body);
      candidates.push(...pivanDefaults.candidates);
      candidates.push(...extractEmbeddedBashPathCandidates(pivanDefaults.scrubbed));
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
  return {
    candidates: spans.map((span) => span.candidate),
    scrubbed: scrubTextSpans(value, spans),
  };
}

function scrubTextSpans(value: string, spans: Array<{ start: number; end: number }>): string {
  if (spans.length === 0) return value;

  let scrubbed = "";
  let offset = 0;
  for (const span of [...spans].sort((left, right) => left.start - right.start)) {
    if (span.start < offset) continue;
    scrubbed += value.slice(offset, span.start);
    scrubbed += " ".repeat(span.end - span.start);
    offset = span.end;
  }
  scrubbed += value.slice(offset);
  return scrubbed;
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

// This is deliberately not a shell parser: uncertain quoting, evaluation, compound
// syntax and redirections disable recognition, leaving the original text visible.
function findSimpleShellSegments(
  command: string,
  allowAdjacentEffects = false,
): Array<{ start: number; end: number; piped: boolean; redirected: boolean }> {
  const segments: Array<{ start: number; end: number; piped: boolean; redirected: boolean }> = [];
  let start = 0;
  let redirected = false;
  let quote: string | undefined;
  let afterPipe = false;
  for (let index = 0; index <= command.length; index += 1) {
    const char = command[index];
    if (quote) {
      if (char === quote) quote = undefined;
      else if (quote === '"') {
        if (char === "`" || (char === "$" && command[index + 1] === "(")) return [];
        // Do not reinterpret escaped quotes, delimiters or line continuations.
        if (char === "\\" && !/[nrt]/.test(command[index + 1] ?? "")) return [];
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    // The two data recognizers can isolate direct commands beside ordinary
    // redirects/&&. They never exempt a redirected member, heredoc or nested code.
    if (allowAdjacentEffects && (char === "<" || char === ">")) {
      if (char === "<" && command[index + 1] === "<") return [];
      redirected = true;
      continue;
    }
    const andList = allowAdjacentEffects && char === "&" && command[index + 1] === "&";
    if (!andList && char && /[(){}<>\\#$`&]/.test(char)) return [];
    if (andList || char === undefined || char === "\n" || char === ";" || char === "|") {
      if (command.slice(start, index).trim()) {
        segments.push({ start, end: index, piped: afterPipe, redirected });
        afterPipe = false;
      }
      redirected = false;
      if (andList) index += 1;
      if (char === "|") {
        const previous = segments[segments.length - 1];
        if (previous) previous.piped = true;
        afterPipe = true;
      }
      start = index + 1;
    }
  }
  if (quote) return [];
  // Do not interpret commands nested inside shell compound syntax.
  if (
    segments.some((segment) =>
      /^\s*(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|function|select|coproc|time)(?:\s|$)/.test(
        command.slice(segment.start, segment.end),
      ),
    )
  )
    return [];

  return segments;
}

function findPrintfDisplaySpans(command: string): Array<{ start: number; end: number }> {
  return findSimpleShellSegments(command).flatMap((segment) => {
    if (segment.piped) return [];
    const text = command.slice(segment.start, segment.end);
    const prefix = /^[ \t]*printf[ \t]+/.exec(text);
    if (!prefix) return [];
    const argsText = text.slice(prefix[0].length);
    // Whole, non-concatenated words only. No options, dynamic formats, or escapes
    // outside quotes; unsupported shapes receive no display exemption.
    const words = parseWholeShellWords(argsText);
    if (!words) return [];
    const values = words.map((word) => word.text);
    if (!isLiteralStringFormat(values[0])) return [];
    if (
      values.some((value) => {
        const literal = value
          .replace(PIVAN_REPOSITORIES_ROOT_DEFAULT_PREFIX, "")
          .replace(/\$HOME\b|\$\{HOME\}/g, "");
        return /[$`]/.test(literal);
      })
    )
      return [];
    return [{ start: segment.start + prefix[0].length, end: segment.end }];
  });
}

type WholeShellWord = { text: string; raw: string; start: number };

function parseWholeShellWords(text: string): WholeShellWord[] | undefined {
  const pattern = /(?:'([^'\n]*)'|"([^"\n]*)"|([A-Za-z0-9_./:%+,=-]+))(?=[ \t]|$)/y;
  const words: WholeShellWord[] = [];
  let offset = 0;
  while (offset < text.length) {
    while (/[ \t]/.test(text[offset] ?? "")) offset += 1;
    if (offset === text.length) break;
    pattern.lastIndex = offset;
    const match = pattern.exec(text);
    if (!match) return undefined;
    words.push({ text: match[1] ?? match[2] ?? match[3] ?? "", raw: match[0], start: offset });
    offset = pattern.lastIndex;
  }
  return words;
}

function isLiteralStringFormat(format: string | undefined): boolean {
  return (
    !!format &&
    !format.startsWith("-") &&
    !/[$`]/.test(format) &&
    !format.replace(/%%|%[-0-9.]*s/g, "").includes("%")
  );
}

function findAwkMatchOperatorSpans(command: string): Array<{ start: number; end: number }> {
  return findSimpleShellSegments(command).flatMap((segment) => {
    const words = parseWholeShellWords(command.slice(segment.start, segment.end));
    if (!words || words[0]?.raw !== "awk") return [];
    // Only the direct, single-quoted program (optionally after -F separator).
    const program = words[words[1]?.raw === "-F" ? 3 : 1];
    if (!program?.raw.startsWith("'")) return [];
    // Recognize one initial predicate, never arbitrary program text. In particular,
    // a tilde in an awk string, regex literal, system() call or file operand stays.
    const predicate =
      /^\s*(?:\$\d+|(?:tolower|toupper)\(\s*\$\d+\s*\)|[A-Za-z_]\w*)\s*(!?~)\s*\//.exec(
        program.text,
      );
    if (!predicate || !hasClosingAwkRegex(program.text, predicate[0].length)) return [];
    const start = segment.start + program.start + 1 + predicate[0].lastIndexOf("~");
    return [{ start, end: start + 1 }];
  });
}

// Only the new root-precheck exemption needs this stronger proof. Keep the older
// path-pattern recognizer's supported dynamic examples unchanged. Both use the
// same option/argument span selection, but no nested program can gain root masking.
function findStaticSearchPatternSpans(command: string): Array<{ start: number; end: number }> {
  return findSimpleShellSegments(command).flatMap((segment) => {
    const text = command.slice(segment.start, segment.end);
    const words = parseWholeShellWords(text);
    if (
      !words ||
      !["rg", "grep"].includes(words[0]?.raw) ||
      words.some((word) => /[$`\\]/.test(word.text))
    )
      return [];
    return findGrepLikeSearchPatternSpans(text, true).map((span) => ({
      start: segment.start + span.start,
      end: segment.start + span.end,
    }));
  });
}

function findTraceDurationSpans(command: string, roots: AllowedRoots) {
  if (!roots.workspaceRoot?.startsWith("/")) return [];
  const taskTrace = new RegExp(
    `^${escapeRegExp(roots.workspaceRoot)}/epics/E[0-9]{4}-[A-Za-z0-9-]+/T[0-9]{4}-[A-Za-z0-9-]+/trace\\.md$`,
  );
  const segments = findSimpleShellSegments(command, true);
  // No shell assignment/source/eval/wrapper may rebind the native task literal.
  // This is finite direct-command recognition, not general shell dataflow.
  const stableTaskBinding = segments.every((segment) =>
    /^\s*(?:node|python3|git|rg|grep|ls|head|tail|wc|true|pivan-harness)(?:[ \t]|$)/.test(
      command.slice(segment.start, segment.end),
    ),
  );
  return segments.flatMap((segment) => {
    if (segment.piped || segment.redirected) return [];
    const words = parseWholeShellWords(command.slice(segment.start, segment.end));
    const target = words?.[3];
    const boundTarget =
      stableTaskBinding &&
      roots.taskPath &&
      target &&
      /^"\$(?:PIVAN_TASK_PATH|\{PIVAN_TASK_PATH\})\/trace\.md"$/.test(target.raw)
        ? `${roots.taskPath}/trace.md`
        : target?.text;
    if (
      !words ||
      words[0]?.raw !== "pivan-harness" ||
      words[1]?.raw !== "trace" ||
      words[2]?.raw !== "append" ||
      !taskTrace.test(boundTarget ?? "") ||
      words.length % 2 !== 0 ||
      words.some((word, index) => index !== 3 && /[$`\\]/.test(word.text)) ||
      (boundTarget === target?.text && /[$`\\]/.test(target?.text ?? ""))
    )
      return [];
    const spans: Array<{ start: number; end: number }> = [];
    for (let index = 4; index < words.length; index += 2) {
      const bullet = words[index + 1];
      if (!["--bullet", "--note"].includes(words[index].raw) || !/^["']/.test(bullet.raw))
        return [];
      // Numeric duration, not home syntax, a username, or a path prefix. A final
      // period is punctuation only at end/whitespace, never before a path suffix.
      const duration =
        /(?:^|[\s([{,:;!?])(~\d+(?:\.\d+)?(?:ms|s|m|h))(?=$|[\s)\]},:;!?]|\.(?=$|\s))/g;
      for (const match of bullet.text.matchAll(duration)) {
        const start = segment.start + bullet.start + 1 + (match.index ?? 0) + match[0].indexOf("~");
        // Scrub only the tilde; every other byte remains available to extraction.
        spans.push({ start, end: start + 1 });
      }
    }
    return spans;
  });
}

// Mask only proven file operands, never a matching path in a different command.
// This legacy convenience is not canonical/executable confinement; strict retains
// its independent path, executable, option and context checks.
function findBundledReaderSpans(command: string, roots: AllowedRoots) {
  const root = roots.bundledSkillsRoot;
  if (!root?.startsWith("/") || /(?:^|\/)\.\.?(?:\/|$)/.test(root)) return [];
  return findSimpleShellSegments(command, true).flatMap((segment) => {
    if (segment.piped || segment.redirected) return [];
    const words = parseWholeShellWords(command.slice(segment.start, segment.end));
    if (!words || !["rg", "grep"].includes(words[0]?.raw)) return [];
    if (words.some((word) => /[$`\\]/.test(word.text))) return [];
    const flags = ["-n", "-i", "-F", "-l", "-c"];
    if (words[0].raw === "rg") flags.push("--no-config", "--no-ignore", "--heading");
    let index = 1;
    while (flags.includes(words[index]?.raw)) index += 1;
    const afterOptions = words[index]?.raw === "--";
    if (afterOptions) index += 1;
    if (!words[index] || (!afterOptions && words[index].raw.startsWith("-"))) return [];
    index += 1; // Exactly one positional pattern, never pattern/config files.
    const files = words.slice(index);
    if (
      !files.length ||
      files.some(
        (word) =>
          !word.text.startsWith(`${root}/`) ||
          !/\/[A-Za-z0-9_-]+\.md$/.test(word.text) ||
          /(?:^|\/)\.\.?(?:\/|$)/.test(word.text) ||
          decidePathCandidate(word.text, roots, true).action !== "allow",
      )
    )
      return [];
    return files.map((word) => ({
      start: segment.start + word.start,
      end: segment.start + word.start + word.raw.length,
    }));
  });
}

function hasClosingAwkRegex(program: string, start: number): boolean {
  let inClass = false;
  for (let index = start; index < program.length; index += 1) {
    const char = program[index];
    if (char === "\\") index += 1;
    else if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) return true;
  }
  return false;
}

// A bounded convenience idiom, not general shell dataflow. Only the standard
// root declaration followed by concrete aliases and known non-evaluating command
// shapes qualifies. Any uncertainty retains the original blocked declaration.
function normalizeScopedRepositoryRootBinding(command: string): string {
  const segments = findSimpleShellSegments(command);
  const first = segments[0];
  if (!first || first.piped) return command;
  const declaration = /^[ \t]*(?:export[ \t]+)?PIVAN_REPOSITORIES_ROOT="([^"\n]+)"[ \t]*$/.exec(
    command.slice(first.start, first.end),
  );
  const root = declaration?.[1];
  if (!root || PIVAN_REPOSITORIES_ROOT_DEFAULT_PREFIX.exec(root)?.[0] !== root) return command;
  const bindings = new Map([["PIVAN_REPOSITORIES_ROOT", root]]);
  const replacements = [{ ...first, text: " ".repeat(first.end - first.start) }];
  let scopedReferences = 0;
  for (const segment of segments.slice(1)) {
    const text = command.slice(segment.start, segment.end);
    // Limit aliases to ordinary lower-case local names, not PATH, BASH_ENV,
    // GIT_CONFIG_* or other executable/configuration environment bindings.
    const assignment = /^[ \t]*([a-z][a-z0-9_]*)="([^"\n]+)"[ \t]*$/.exec(text);
    if (assignment) {
      if (segment.piped || bindings.has(assignment[1])) return command;
      const value = resolveConcreteRootReference(assignment[2], bindings, root);
      if (!value) return command;
      bindings.set(assignment[1], value);
      replacements.push({ ...segment, text: `${assignment[1]}="${value}"` });
      scopedReferences += 1;
      continue;
    }
    const words = parseWholeShellWords(text);
    if (!words?.length) return command;
    const normalized: string[] = [];
    const values: string[] = [];
    for (const word of words) {
      if (word.text.includes("$")) {
        if (!word.raw.startsWith('"')) return command;
        const value = resolveConcreteRootReference(word.text, bindings, root);
        if (!value) return command;
        normalized.push(`"${value}"`);
        values.push(value);
        scopedReferences += 1;
      } else {
        // Bare variable names can expose the exported root through env/interpreters.
        if (word.text.includes("PIVAN_REPOSITORIES_ROOT") || word.text.includes("`"))
          return command;
        normalized.push(word.raw);
        values.push(word.text);
      }
    }
    if (!isRootBindingReadCommand(values, root)) return command;
    replacements.push({ ...segment, text: normalized.join(" ") });
  }
  if (!scopedReferences) return command;
  let normalized = command;
  for (const replacement of replacements.reverse()) {
    normalized =
      normalized.slice(0, replacement.start) + replacement.text + normalized.slice(replacement.end);
  }
  return normalized;
}

function resolveConcreteRootReference(
  value: string,
  bindings: Map<string, string>,
  root: string,
): string | undefined {
  const reference = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))((?:\/[A-Za-z0-9_.@+-]+)*)$/.exec(
    value,
  );
  if (!reference) return undefined;
  const bound = bindings.get(reference[1] ?? reference[2]);
  if (!bound) return undefined;
  const resolved = bound + reference[3];
  const suffix = resolved.slice(root.length);
  if (
    !suffix.startsWith("/") ||
    suffix
      .split("/")
      .slice(1)
      .some((part) => !part || part === "." || part === "..")
  )
    return undefined;
  return resolved;
}

function isRootBindingReadCommand(words: string[], root: string): boolean {
  // Do not let removal of the declaration expose literal slash/traversal gaps
  // in the older heuristic extractor (which is not a canonical-path resolver).
  if (words.some((word) => word === "/" || /(?:^|\/)\.\.?(?:\/|$)/.test(word))) return false;
  switch (words[0]) {
    case "printf":
      return isLiteralStringFormat(words[1]);
    case "git":
      return (
        words[1] === "-C" &&
        words[2]?.startsWith(`${root}/`) === true &&
        words[3] === "status" &&
        words.slice(4).every((word) => ["--short", "--branch", "--porcelain"].includes(word))
      );
    case "head":
      return words.length === 3 && words[1] === "-n" && /^\d+$/.test(words[2]);
    case "ls":
      return (
        words.length > 1 &&
        words
          .slice(1)
          .every((word) => !word.startsWith("-") || /^-[aldh]+$/.test(word) || word === "--")
      );
    case "rg": {
      if (words[1] !== "--files") return false;
      let afterOptions = false;
      let paths = 0;
      for (let index = 2; index < words.length; index += 1) {
        const word = words[index];
        if (!afterOptions && word === "--") {
          afterOptions = true;
          continue;
        }
        if (!afterOptions && word === "--hidden") continue;
        if (!afterOptions && word === "-g") {
          if (!words[++index]) return false;
          continue;
        }
        if (!afterOptions && word.startsWith("-")) return false;
        paths += 1;
      }
      return paths > 0;
    }
    default:
      return false;
  }
}

function findGrepLikeSearchPatternSpans(
  command: string,
  staticRootCheck = false,
): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  for (const match of command.matchAll(/(?:^|[\s;|&])(?:rg|grep)(?=\s)/g)) {
    const commandStart = (match.index ?? 0) + match[0].length;
    const commandEnd = findCommandSegmentEnd(command, commandStart);
    const args = parseShellTokens(command, commandStart, commandEnd);
    let afterDoubleDash = false;
    let hasExplicitPattern = false;

    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index];

      if (!afterDoubleDash && arg.text === "--") {
        afterDoubleDash = true;
        continue;
      }

      if (!afterDoubleDash) {
        const option = classifyGrepLikeOption(arg);
        if (option.kind === "flag") {
          if (
            staticRootCheck &&
            !/^(?:-[nHhilovwqRsS]+|--(?:heading|line-number|with-filename|no-heading|hidden|fixed-strings|ignore-case|word-regexp|count|recursive))$/.test(
              arg.text,
            )
          )
            return [];
          continue;
        }
        if (option.kind === "value") {
          if (option.consumesNext) index += 1;
          if (option.providesPattern) hasExplicitPattern = true;
          continue;
        }
        if (option.kind === "pattern") {
          if (option.valueSpan) spans.push(option.valueSpan);
          else if (option.consumesNext && args[index + 1]) {
            index += 1;
            spans.push(args[index].quoteSpan ?? args[index]);
          }
          hasExplicitPattern = true;
          continue;
        }
      }

      if (!hasExplicitPattern) {
        if (arg.quoteSpan) spans.push(arg.quoteSpan);
        hasExplicitPattern = true;
      }
    }
    // Static callers proved a direct command; never scan rg-looking argument data.
    if (staticRootCheck) break;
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
  start: number;
  end: number;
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
        start: quoteStart,
        end: index,
        quoteSpan: { start: quoteStart, end: index },
      });
      continue;
    }

    const tokenStart = index;
    while (index < end && !/\s/.test(command[index] ?? "")) index += 1;
    tokens.push({ text: command.slice(tokenStart, index), start: tokenStart, end: index });
  }
  return tokens;
}

type GrepLikeOption =
  | { kind: "none" }
  | { kind: "flag" }
  | { kind: "value"; consumesNext: boolean; providesPattern?: boolean }
  | { kind: "pattern"; consumesNext: boolean; valueSpan?: { start: number; end: number } };

const GREP_LIKE_LONG_VALUE_OPTIONS = new Set([
  "--after-context",
  "--before-context",
  "--color",
  "--colors",
  "--context",
  "--encoding",
  "--engine",
  "--glob",
  "--iglob",
  "--max-columns",
  "--max-count",
  "--max-depth",
  "--replace",
  "--sort",
  "--threads",
  "--type",
  "--type-not",
]);
const GREP_LIKE_SHORT_VALUE_OPTIONS = new Set(["A", "B", "C", "M", "T", "f", "g", "m", "r", "t"]);
const GREP_LIKE_LONG_PATTERN_FILE_OPTIONS = new Set(["--file"]);
const GREP_LIKE_LONG_NO_POSITIONAL_PATTERN_OPTIONS = new Set(["--files"]);
const GREP_LIKE_LONG_PATTERN_OPTIONS = new Set(["--regexp"]);

function classifyGrepLikeOption(arg: ShellToken): GrepLikeOption {
  const value = arg.text;
  if (!value.startsWith("-") || value === "-") return { kind: "none" };

  if (value.startsWith("--")) {
    const equalsIndex = value.indexOf("=");
    const name = equalsIndex >= 0 ? value.slice(0, equalsIndex) : value;
    if (GREP_LIKE_LONG_PATTERN_OPTIONS.has(name)) {
      if (equalsIndex >= 0)
        return {
          kind: "pattern",
          consumesNext: false,
          valueSpan: { start: arg.start + equalsIndex + 1, end: arg.end },
        };
      return { kind: "pattern", consumesNext: true };
    }
    if (GREP_LIKE_LONG_VALUE_OPTIONS.has(name))
      return { kind: "value", consumesNext: equalsIndex < 0 };
    if (GREP_LIKE_LONG_PATTERN_FILE_OPTIONS.has(name))
      return { kind: "value", consumesNext: equalsIndex < 0, providesPattern: true };
    if (GREP_LIKE_LONG_NO_POSITIONAL_PATTERN_OPTIONS.has(name))
      return { kind: "value", consumesNext: false, providesPattern: true };
    return { kind: "flag" };
  }

  if (value === "-e") return { kind: "pattern", consumesNext: true };
  if (value.startsWith("-e") && value.length > 2)
    return {
      kind: "pattern",
      consumesNext: false,
      valueSpan: { start: arg.start + 2, end: arg.end },
    };

  const optionName = value[1];
  if (optionName === "f")
    return { kind: "value", consumesNext: value.length === 2, providesPattern: true };
  if (optionName && GREP_LIKE_SHORT_VALUE_OPTIONS.has(optionName))
    return { kind: "value", consumesNext: value.length === 2 };

  return { kind: "flag" };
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
