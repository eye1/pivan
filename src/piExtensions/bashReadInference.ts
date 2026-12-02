// Pure recognition of plain Bash file reads for Cockpit's inferred read widgets.
// Display metadata only: never authorization, never evaluation or execution, and
// independent of the tool boundary guard's decisions.
import type { ShellNode } from "./toolBoundaryParser.ts";

type BashReadRange =
  | { kind: "whole" }
  | { kind: "tail"; count: number }
  // Inclusive 1-based line ranges; "$" is the file's last line.
  | { kind: "lines"; ranges: Array<[number, number | "$"]> };
export type BashReadCommand = "cat" | "nl" | "head" | "tail" | "sed" | "awk";
export type BashReadOperand = { path: string; command: BashReadCommand; range: BashReadRange };
export type BashReadContext = {
  /** Absolute physical starting cwd bound for this invocation. */
  cwd: string;
  /** Bound literal values (for example origin PIVAN_* values). */
  literals: Record<string, string>;
  /** Proven alias → physical path prefixes, applied like the log-origin path. */
  pathAliases?: Record<string, string>;
};

const MAX_OPERANDS_PER_COMMAND = 32;
const MAX_OPERANDS_PER_CALL = 256;
const MAX_LINE = 100_000_000;
const STRUCTURE = new Set(["program", "list", "comment"]);
const WORD_TYPES = new Set([
  "command_name",
  "word",
  "number",
  "string",
  "string_content",
  "raw_string",
  "concatenation",
  "expansion",
  "simple_expansion",
  "variable_name",
]);

/** Same rule as the log-reference path: absolute, no control characters, no `..`. */
function normalizeReadPath(path: string): string | undefined {
  if (!path.startsWith("/") || Array.from(path).some((char) => char.charCodeAt(0) < 32))
    return undefined;
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") return undefined;
    if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function resolvePath(
  raw: string,
  cwd: string | undefined,
  aliases: Record<string, string>,
): string | undefined {
  if (!raw) return undefined;
  const target = normalizeReadPath(raw.startsWith("/") ? raw : cwd ? `${cwd}/${raw}` : "");
  if (!target) return undefined;
  const alias = Object.keys(aliases)
    .sort((a, b) => b.length - a.length)
    .find((name) => target === name || target.startsWith(`${name}/`));
  return alias ? normalizeReadPath(aliases[alias] + target.slice(alias.length)) : target;
}

/**
 * Static word value or undefined. Unlike the guard's decoder, an unquoted bound
 * literal is accepted when its value cannot split or glob; that is equivalent to
 * the quoted form for reading purposes. Unbound names are unresolved.
 */
function readWord(node: ShellNode, literals: Record<string, string>): string | undefined {
  const allowed = (n: ShellNode): boolean =>
    !n.named || (WORD_TYPES.has(n.type) && n.children.every(allowed));
  if (!allowed(node)) return undefined;
  const text = node.text;
  let quote = "";
  let result = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" && quote !== '"') {
      quote = quote === "'" ? "" : "'";
      continue;
    }
    if (c === '"' && quote !== "'") {
      quote = quote === '"' ? "" : '"';
      continue;
    }
    if (quote === "'") {
      result += c;
      continue;
    }
    if (c === "\\") {
      const next = text[++i];
      if (next === undefined) return undefined;
      if (next === "\n") continue;
      result += quote === '"' && !["$", "`", '"', "\\"].includes(next) ? `\\${next}` : next;
      continue;
    }
    if (c === "$") {
      const match = text
        .slice(i)
        .match(/^\$(?:\{([A-Za-z_][A-Za-z_0-9]*)\}|([A-Za-z_][A-Za-z_0-9]*))/);
      if (!match) return undefined;
      const value = literals[match[1] || match[2]];
      if (value === undefined) return undefined;
      if (!quote && /[\s*?[\]{}~]/.test(value)) return undefined;
      result += value;
      i += match[0].length - 1;
      continue;
    }
    if (c === "`" || (!quote && /[\s~*?{}[\]<>|&();]/.test(c))) return undefined;
    result += c;
  }
  return quote ? undefined : result;
}

/** True when a word has an unquoted glob or brace character (bash would expand it). */
function unquotedPattern(text: string): boolean {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && quote !== "'") i++;
    else if (c === "'" && quote !== '"') quote = quote === "'" ? "" : "'";
    else if (c === '"' && quote !== "'") quote = quote === '"' ? "" : '"';
    else if (!quote && /[*?[{]/.test(c)) return true;
  }
  return false;
}

function wordsOnly(node: ShellNode): boolean {
  return node.children.every(
    (child) =>
      !child.named ||
      ((WORD_TYPES.has(child.type) || child.type === "variable_assignment") &&
        !(child.type === "word" && unquotedPattern(child.text)) &&
        wordsOnly(child)),
  );
}

/**
 * Whole-call structural gate: only `;`/newline and `&&` chains of simple commands,
 * assignments and declarations made of plain words. Pipelines, `||`, `&`,
 * redirections, subshells, substitutions, loops, heredocs and globs reject all.
 */
function structurallySupported(node: ShellNode): boolean {
  if (node.type === "program" || node.type === "list") {
    const allowedToken = node.type === "list" ? "&&" : ";";
    return node.children.every((child) =>
      child.named
        ? [
            ...STRUCTURE,
            "command",
            "variable_assignment",
            "declaration_command",
            "unset_command",
          ].includes(child.type) && structurallySupported(child)
        : child.type === allowedToken,
    );
  }
  if (node.type === "comment") return true;
  return wordsOnly(node);
}

function positiveLine(text: string | undefined): number | undefined {
  if (!text || !/^\d{1,9}$/.test(text)) return undefined;
  const value = Number(text);
  return value >= 1 && value <= MAX_LINE ? value : undefined;
}

function sedRanges(scripts: string[]): Array<[number, number | "$"]> | undefined {
  const ranges: Array<[number, number | "$"]> = [];
  for (const script of scripts)
    for (const part of script.split(";")) {
      const command = part.trim();
      if (!command) continue;
      const match = command.match(/^(\d+)(?:\s*,\s*(\d+|\$))?\s*p$/);
      if (!match) return undefined;
      const start = positiveLine(match[1]);
      const end = match[2] === "$" ? "$" : match[2] ? positiveLine(match[2]) : start;
      if (start === undefined || end === undefined || (end !== "$" && end < start))
        return undefined;
      ranges.push([start, end]);
    }
  return ranges.length ? ranges : undefined;
}

function awkRange(program: string): [number, number] | undefined {
  const between = program.match(/^\s*NR\s*>=\s*(\d+)\s*&&\s*NR\s*<=\s*(\d+)\s*$/);
  if (between) {
    const start = positiveLine(between[1]);
    const end = positiveLine(between[2]);
    return start !== undefined && end !== undefined && end >= start ? [start, end] : undefined;
  }
  const single = program.match(/^\s*NR\s*==\s*(\d+)\s*$/);
  const line = positiveLine(single?.[1]);
  return line === undefined ? undefined : [line, line];
}

type Recognized = { command: BashReadCommand; files: string[]; range: BashReadRange };

/** One simple command's read operands, or undefined for anything unsupported. */
function recognizeCommand(name: string, args: string[]): Recognized | undefined {
  const files = (values: string[]) => values.filter((value) => value !== "-");
  if (name === "cat") {
    if (args.some((arg) => arg.startsWith("-") && arg !== "-")) return undefined;
    return { command: "cat", files: files(args), range: { kind: "whole" } };
  }
  if (name === "nl") {
    const rest = args[0] === "-ba" ? args.slice(1) : args;
    if (!rest.length || rest.some((arg) => arg.startsWith("-") && arg !== "-")) return undefined;
    return { command: "nl", files: files(rest), range: { kind: "whole" } };
  }
  if (name === "head" || name === "tail") {
    let count = 10;
    let rest = args;
    if (args[0] === "-n") {
      const value = positiveLine(args[1]);
      if (value === undefined) return undefined;
      count = value;
      rest = args.slice(2);
    } else if (/^-\d+$/.test(args[0] ?? "")) {
      const value = positiveLine(args[0].slice(1));
      if (value === undefined) return undefined;
      count = value;
      rest = args.slice(1);
    }
    if (!rest.length || rest.some((arg) => arg.startsWith("-") && arg !== "-")) return undefined;
    return {
      command: name,
      files: files(rest),
      range: name === "head" ? { kind: "lines", ranges: [[1, count]] } : { kind: "tail", count },
    };
  }
  if (name === "sed") {
    // sed numbers lines across all its inputs, so only one file keeps ranges exact.
    if (args[0] !== "-n") return undefined;
    const scripts: string[] = [];
    let i = 1;
    if (args[i] === "-e") {
      while (args[i] === "-e" && args[i + 1] !== undefined) {
        scripts.push(args[i + 1]);
        i += 2;
      }
    } else if (args[i] !== undefined) scripts.push(args[i++]);
    const rest = args.slice(i);
    const ranges = sedRanges(scripts);
    if (!ranges || rest.length !== 1 || rest[0].startsWith("-")) return undefined;
    return { command: "sed", files: rest, range: { kind: "lines", ranges } };
  }
  if (name === "awk") {
    const range = args.length === 2 ? awkRange(args[0]) : undefined;
    if (!range || args[1].startsWith("-")) return undefined;
    return { command: "awk", files: [args[1]], range: { kind: "lines", ranges: [range] } };
  }
  return undefined;
}

/**
 * Ordered read operands for a parsed Bash command. Any unsupported structure
 * anywhere yields nothing; unsupported individual commands contribute nothing.
 */
export function recognizeBashReads(root: ShellNode, context: BashReadContext): BashReadOperand[] {
  if (root.type !== "program" || !structurallySupported(root)) return [];
  if (!context.cwd.startsWith("/")) return [];
  const aliases = context.pathAliases ?? {};
  const literals: Record<string, string> = { ...context.literals };
  let cwd: string | undefined = normalizeReadPath(context.cwd);
  const result: BashReadOperand[] = [];

  const assign = (node: ShellNode) => {
    const name = node.children.find((child) => child.type === "variable_name")?.text;
    if (!name) return;
    const valueNode = node.children.filter((child) => child.named)[1];
    const value = valueNode ? readWord(valueNode, literals) : "";
    if (value === undefined || value.length > 8192) delete literals[name];
    else literals[name] = value;
  };
  const declare = (node: ShellNode) => {
    // `export NAME=value` binds like an assignment; other declarations and unset
    // make the named literals unknown rather than modeling their semantics.
    const exporting = node.children.some((child) => !child.named && child.type === "export");
    for (const child of node.children) {
      if (exporting && child.type === "variable_assignment") assign(child);
      else if (!exporting && child.named) {
        const name =
          child.type === "variable_assignment"
            ? child.children.find((part) => part.type === "variable_name")?.text
            : child.text;
        if (name) delete literals[name];
      }
    }
  };
  const visit = (node: ShellNode) => {
    if (result.length >= MAX_OPERANDS_PER_CALL) return;
    if (node.type === "program" || node.type === "list") {
      for (const child of node.children) if (child.named) visit(child);
      return;
    }
    if (node.type === "variable_assignment") return assign(node);
    if (node.type === "declaration_command" || node.type === "unset_command") return declare(node);
    if (node.type !== "command") return;
    const commandName = node.children.find((child) => child.type === "command_name");
    const name = commandName ? readWord(commandName, literals) : undefined;
    const prefixed = node.children.some((child) => child.type === "variable_assignment");
    if (name === "cd" || name === "pushd" || name === "popd") {
      const operands = node.children.filter((child) => child.named && child !== commandName);
      const target = operands.length === 1 ? readWord(operands[0], literals) : undefined;
      cwd =
        name === "cd" && !prefixed && target && !target.startsWith("-")
          ? resolvePath(target, cwd, aliases)
          : undefined;
      return;
    }
    // Per-command environment prefixes are not modeled as reads.
    if (typeof name !== "string" || prefixed) return;
    const args = node.children
      .filter((child) => child.named && child !== commandName)
      .map((child) => readWord(child, literals));
    if (args.some((arg) => arg === undefined)) return;
    const recognized = recognizeCommand(name, args as string[]);
    if (!recognized || recognized.files.length > MAX_OPERANDS_PER_COMMAND) return;
    for (const file of recognized.files) {
      const path = resolvePath(file, cwd, aliases);
      if (path && result.length < MAX_OPERANDS_PER_CALL)
        result.push({ path, command: recognized.command, range: recognized.range });
    }
  };
  visit(root);
  return result;
}
