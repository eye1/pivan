/** Recognition never reads files, evaluates shell expressions, or grants filesystem authority. */
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
export type ToolLogReference = { start: number; end: number; target?: string; reason?: string };
type Word = { start: number; end: number; raw: string; operator?: boolean; complete: boolean };
const MAX_SCAN = 64 * 1024;
const MAX_REFERENCES = 128;
const PATH_NAMES =
  /^(?:PIVAN_(?:WORKSPACE_ROOT|TASK_PATH|TASK_SCRATCH|EPIC_PATH|REPO_PATH|REPOSITORIES_ROOT|WORKTREE_ROOT|SOURCE_WORKTREE|EPIC_ID|REPO_NAME)|PIVAN_SOURCE_REPO_[0-9]+_WORKTREE)$/;

function words(text: string): Word[] {
  const result: Word[] = [];
  let i = 0;
  while (i < Math.min(text.length, MAX_SCAN)) {
    if (text[i] === "\n") {
      result.push({ start: i, end: i + 1, raw: ";", operator: true, complete: true });
      i++;
      continue;
    }
    if (/\s/.test(text[i])) {
      i++;
      continue;
    }
    if (text[i] === "#") {
      while (i < Math.min(text.length, MAX_SCAN) && text[i] !== "\n") i++;
      continue;
    }
    const start = i;
    const op = text.slice(i, MAX_SCAN).match(/^(?:\d*(?:>>?|<<|<)|&>>?|&&|\|\||[;|&])/);
    if (op) {
      i += op[0].length;
      result.push({ start, end: i, raw: op[0], operator: true, complete: true });
      continue;
    }
    let quote = "";
    while (i < Math.min(text.length, MAX_SCAN)) {
      const char = text[i];
      if (char === "\\" && quote !== "'") {
        i += 2;
        continue;
      }
      if (quote) {
        if (char === quote) quote = "";
        i++;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        i++;
        continue;
      }
      if (/\s|[<>;|&]/.test(char)) break;
      i++;
    }
    result.push({
      start,
      end: Math.min(i, text.length),
      raw: text.slice(start, i),
      complete: !quote && i <= text.length && i < MAX_SCAN,
    });
  }
  return result;
}
function isOperand(word: Word | undefined): word is Word {
  return !!word && !word.operator;
}
function normalize(path: string): string | undefined {
  if (!path.startsWith("/") || Array.from(path).some((char) => char.charCodeAt(0) < 32))
    return undefined;
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") return undefined;
    else if (part && part !== ".") parts.push(part);
  }
  return "/" + parts.join("/");
}
function expand(
  raw: string,
  values: Record<string, string>,
  assignment = false,
): string | undefined {
  let value = "",
    quote = "";
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (char === "'" && quote !== '"') {
      quote = quote ? "" : "'";
      continue;
    }
    if (char === '"' && quote !== "'") {
      quote = quote ? "" : '"';
      continue;
    }
    if (char === "\\" && quote !== "'") {
      const next = raw[++i];
      if (!next) return undefined;
      if (quote === '"' && !/[$`"\\\n]/.test(next)) value += "\\";
      value += next;
      continue;
    }
    if (quote !== "'" && char === "$") {
      const match = raw
        .slice(i)
        .match(/^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}|([A-Za-z_][A-Za-z0-9_]*))/);
      if (!match) return undefined;
      const name = match[1] ?? match[3];
      if (!Object.prototype.hasOwnProperty.call(values, name) || !values[name]) return undefined;
      if (!assignment && !quote && /[\s*?[\]]/.test(values[name])) return undefined;
      value += values[name];
      i += match[0].length - 1;
      continue;
    }
    if ((!quote && /[`*?[\](){}]/.test(char)) || (quote === '"' && char === "`")) return undefined;
    value += char;
  }
  return quote || (value.includes("$") && !value.startsWith("/")) ? undefined : value;
}
function isDiagnosticReference(path: string): boolean {
  // Numeric metadata may end here or introduce a column/matched-text suffix.
  // Classify before cleanup so no filename prefix can become a preview target.
  return /:\d+(?=:|$|[.,;)]+$)/.test(path);
}
function isSimpleFilePath(path: string): boolean {
  if (path.endsWith("/") || isDiagnosticReference(path)) return false;
  const basename = path.slice(path.lastIndexOf("/") + 1);
  const dot = basename.lastIndexOf(".");
  return dot > 0 && dot < basename.length - 1;
}
function isOrdinaryLogOperand(raw: string, values: Record<string, string>): boolean {
  // Classify whole operands, never substrings inside options, assignments or programs.
  // Unknown expansion can retain an unresolved span only with a visible .log suffix;
  // proven aliases such as "$LOG" are classified by their expanded value instead.
  const path = expand(raw, values) ?? raw.replace(/^["']|["']$/g, "");
  return (
    path.endsWith(".log") &&
    isSimpleFilePath(path) &&
    !/^(?:-|[A-Za-z_][A-Za-z0-9_]*=|[A-Za-z][A-Za-z0-9+.-]*:|\/\/)/.test(path) &&
    !/[<>;|&`*?[\]()]/.test(path)
  );
}
function resolve(raw: string, values: Record<string, string>, cwd?: string): string | undefined {
  const path = expand(raw, values);
  if (!path) return undefined;
  return normalize(path.startsWith("/") ? path : cwd ? `${cwd}/${path}` : "");
}
function nonLogValuesAfterCommand(
  command: string,
  firstOperand: Word | undefined,
  values: Record<string, string>,
): Record<string, string> {
  // Keep the legacy non-log destination policy separate from simple .log
  // navigation. This command catalog is never used for log binding lifetime.
  const firstArgument = isOperand(firstOperand) ? expand(firstOperand.raw, values) : undefined;
  const preservesScratch =
    ["npx", "python3", "tail"].includes(command) ||
    (command === "printf" && firstArgument !== undefined && !firstArgument.startsWith("-v"));
  return preservesScratch && values.PIVAN_TASK_SCRATCH
    ? { PIVAN_TASK_SCRATCH: values.PIVAN_TASK_SCRATCH }
    : {};
}
function applyAssignments(
  values: Record<string, string>,
  assignments: Record<string, string | undefined>,
): void {
  for (const [name, value] of Object.entries(assignments)) {
    delete values[name];
    if (value !== undefined) values[name] = value;
  }
}
function invalidatesLogBindings(
  command: Word,
  first: Word | undefined,
  values: Record<string, string>,
): boolean {
  if (expand(command.raw, values) !== "printf") return false;
  const argument = isOperand(first) ? expand(first.raw, values) : undefined;
  // Assignment mode (also quoted/expanded) or an unproven option cannot
  // preserve bindings. Later ordinary commands never restore origin.
  return argument === undefined || argument.startsWith("-v");
}
export function toolLogReferences(
  text: string,
  mode: "input" | "output",
  origin?: ToolLogOrigin,
  streaming = false,
): ToolLogReference[] {
  let values = Object.fromEntries(
    Object.entries(origin?.values ?? {}).filter(([name]) => PATH_NAMES.test(name)),
  );
  // Logs use recorded bindings across ordinary commands, not inferred command
  // effects. Explicit straight-line assignments replace/delete these values;
  // unsafe constructs are rejected below. Non-log destinations retain their
  // existing conservative context independently.
  let logValues = { ...values };
  let cwd = origin?.cwd;
  let aliasesProven = true;
  const result: ToolLogReference[] = [];
  const add = (word: Word) => {
    if (
      result.length >= MAX_REFERENCES ||
      !word.complete ||
      (streaming && word.end === text.length)
    )
      return;
    // Check before normalization loses trailing slashes. Unavailable/unsupported
    // expansion still retains the existing unresolved-origin explanation.
    const logPath = expand(word.raw, logValues);
    const referenceValues = (logPath ?? word.raw.replace(/^["']|["']$/g, "")).endsWith(".log")
      ? logValues
      : values;
    const expanded = expand(word.raw, referenceValues);
    if (
      isDiagnosticReference(word.raw.replace(/^["']|["']$/g, "")) ||
      (expanded !== undefined && !isSimpleFilePath(expanded))
    )
      return;
    let target = resolve(word.raw, referenceValues, cwd);
    if (target) {
      for (const [alias, physical] of Object.entries(origin?.pathAliases ?? {}).sort(
        ([a], [b]) => b.length - a.length,
      )) {
        if (target === alias || target.startsWith(`${alias}/`)) {
          target = aliasesProven ? normalize(physical + target.slice(alias.length)) : undefined;
          break;
        }
      }
    }
    result.push({
      start: word.start,
      end: word.end,
      target,
      reason: target ? undefined : "Origin context unavailable or unsupported shell expression",
    });
  };
  if (mode === "output") {
    // Quoted concrete paths may contain spaces; unquoted candidates require a path prefix.
    const pattern =
      /(["'])((?:\/|\.\.?\/|\$(?:\{)?PIVAN_)[^\r\n]*?)\1|(?:^|[\s(])((?:\/|\.\.?\/|\$(?:\{)?PIVAN_)[^\s<>"']+)/g;
    for (const match of text.slice(0, MAX_SCAN).matchAll(pattern)) {
      const boundary = (match.index ?? 0) + match[0].length;
      if (match[3] && boundary === MAX_SCAN && text.length > MAX_SCAN && !/\s/.test(text[boundary]))
        continue;
      // Reject the whole diagnostic reference before punctuation cleanup, including
      // a line/column suffix outside a quoted filename (never link its prefix).
      const candidate = match[3] ?? match[2];
      if (
        isDiagnosticReference(candidate) ||
        (!match[3] && /^:\d+(?=:|$|[\s.,;)])/.test(text.slice(boundary)))
      )
        continue;
      const raw = (match[3] ?? match[0]).replace(/[.,;:)]+$/, "");
      const start = (match.index ?? 0) + match[0].indexOf(match[3] ?? match[0]);
      if (raw.startsWith("//") || raw === "/" || raw.includes("://")) continue;
      add({ start, end: start + raw.length, raw, complete: true });
    }
    return result;
  }
  const tokens = words(text);
  // Compound shell programs cannot supply straight-line provenance. In particular,
  // heredoc/script contents are never interpreted as command redirects.
  if (
    tokens.some(
      (word, index) =>
        /^\d*<</.test(word.raw) ||
        ["||", "!"].includes(word.raw) ||
        (word.raw === "&" &&
          !(
            /^\d*>>?$/.test(tokens[index - 1]?.raw ?? "") &&
            /^(?:\d+|-)$/.test(tokens[index + 1]?.raw ?? "")
          )),
    ) ||
    tokens.some(
      (word) =>
        /^(?:for|while|until|function|case|if|select|eval|source|\.|unset|export|declare|readonly|local|pushd|popd|read|let)$/.test(
          word.raw,
        ) || /^[(){}]|^[A-Za-z_][A-Za-z0-9_]*\(\)/.test(word.raw),
    ) ||
    /\$\(|`/.test(text.slice(0, MAX_SCAN))
  )
    return [];
  let commandStart = true,
    mayMutateContext = false,
    tee = false;
  let preservedScratch: Record<string, string> = {};
  let pendingAssignments: Record<string, string | undefined> = {};
  let pendingLogAssignments: Record<string, string | undefined> = {};
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i];
    if (/^(?:\d*>>?|&>>?)$/.test(word.raw)) {
      const next = tokens[i + 1];
      if (isOperand(next)) add(next);
      i += next?.raw === "&" ? 2 : 1;
      continue;
    }
    if (/^\d*<$/.test(word.raw)) {
      // An input-redirection target is not an ordinary command operand.
      if (isOperand(tokens[i + 1])) i++;
      continue;
    }
    if (word.operator) {
      if (commandStart && (word.raw === ";" || word.raw === "&&")) {
        applyAssignments(values, pendingAssignments);
        applyAssignments(logValues, pendingLogAssignments);
      }
      if (mayMutateContext && [";", "&&"].includes(word.raw)) {
        // Only non-log destination values depend on command spelling. Logs keep
        // their current bindings, but cwd/physical aliases remain conservative.
        values = preservedScratch;
        cwd = undefined;
        aliasesProven = false;
      }
      pendingAssignments = {};
      pendingLogAssignments = {};
      mayMutateContext = false;
      preservedScratch = {};
      commandStart = true;
      tee = false;
      continue;
    }
    if (commandStart) {
      const assignment = word.raw.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s);
      if (assignment) {
        if (assignment[1] === "IFS") return [];
        const value = expand(assignment[2], values, true);
        pendingAssignments[assignment[1]] = value && word.complete ? value : undefined;
        const logValue = expand(assignment[2], logValues, true);
        pendingLogAssignments[assignment[1]] = logValue && word.complete ? logValue : undefined;
        continue;
      }
      commandStart = false;
      mayMutateContext = word.raw !== "cd";
      preservedScratch = nonLogValuesAfterCommand(word.raw, tokens[i + 1], values);
      if (invalidatesLogBindings(word, tokens[i + 1], logValues)) logValues = {};
      if (word.raw === "cd") {
        const next = tokens[++i];
        const separator = tokens[i + 1];
        if (!separator || ![";", "&&"].includes(separator.raw)) return [];
        cwd = separator.raw === "&&" && next?.complete ? resolve(next.raw, values, cwd) : undefined;
      }
      tee = word.raw === "tee";
      continue;
    }
    if ((tee && !word.raw.startsWith("-")) || isOrdinaryLogOperand(word.raw, logValues)) add(word);
  }
  return result;
}
