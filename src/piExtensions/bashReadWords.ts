import type { ShellNode } from "./toolBoundaryParser.ts";

export type ShellWord = { text: string; glob: boolean };
export type ShellScope = { cwd: ShellWord | undefined; vars: Map<string, ShellWord> };

const MAX_VALUE_CHARS = 8192;
const TASK_SCRATCH =
  /^\$\(\s*pivan-harness\s+task-scratch\s+path\s+("[^"]*"|[^\s()"]+)((?:\s+--category\s+[\w-]+|\s+--create|\s+2>\s*\/dev\/null)*)\s*\)/;
const MATCHED_NAMES =
  /^\$\(\s*(?:ls(?:\s+-[d1]+)?|echo)\s+([^\s|()]+)(?:\s+2>\s*\/dev\/null)?(?:\s*\|\s*(?:head|tail)\s+(?:-n\s*1|-1))?\s*\)/;

export function escapeGlob(text: string): string {
  return text.replace(/[\\*?[\]{}]/g, "\\$&");
}

export function literalWord(text: string): ShellWord {
  return { text, glob: false };
}

type Expansion = { word: ShellWord; length: number };

function expansion(rest: string, scope: ShellScope): Expansion | undefined {
  const pwd = rest.match(/^\$\(\s*pwd\s*\)/);
  if (pwd) return scope.cwd && { word: scope.cwd, length: pwd[0].length };
  const scratch = rest.match(TASK_SCRATCH);
  if (scratch) {
    const task = readText(scratch[1], scope);
    const base = scope.vars.get("PIVAN_TASK_SCRATCH");
    if (!base || !task || task.text !== scope.vars.get("PIVAN_TASK_PATH")?.text) return undefined;
    const category = scratch[2].match(/--category\s+([\w-]+)/)?.[1];
    const text = category ? `${base.text}/${category}` : base.text;
    return { word: literalWord(text), length: scratch[0].length };
  }
  const listed = rest.match(MATCHED_NAMES);
  if (listed) {
    const names = readText(listed[1], scope);
    return names?.glob ? { word: names, length: listed[0].length } : undefined;
  }
  const variable = rest.match(
    /^\$(?:\{([A-Za-z_]\w*)(?::?[-?=](?:[^{}]|\$\{[^{}]*\})*)?\}|([A-Za-z_]\w*))/,
  );
  if (!variable) return undefined;
  const name = variable[1] ?? variable[2];
  const word = name === "PWD" ? scope.cwd : scope.vars.get(name);
  return word && { word, length: variable[0].length };
}

export function readText(text: string, scope: ShellScope): ShellWord | undefined {
  let quote = "";
  let literal = "";
  let pattern = "";
  let glob = false;
  const add = (value: string) => {
    literal += value;
    pattern += escapeGlob(value);
  };
  const addPattern = (value: string) => {
    literal += value;
    pattern += value;
    glob = true;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" && quote !== '"') quote = quote === "'" ? "" : "'";
    else if (c === '"' && quote !== "'") quote = quote === '"' ? "" : '"';
    else if (quote === "'") add(c);
    else if (c === "\\") {
      const next = text[++i];
      if (next === undefined) return undefined;
      if (next !== "\n") add(quote === '"' && !'$`"\\'.includes(next) ? `\\${next}` : next);
    } else if (c === "$") {
      const found = expansion(text.slice(i), scope);
      if (!found) return undefined;
      const value = found.word;
      if (value.glob) {
        literal += value.text;
        pattern += value.text;
        glob = true;
      } else if (quote) add(value.text);
      else if (/\s/.test(value.text)) return undefined;
      else if (/[*?[]/.test(value.text)) addPattern(value.text);
      else add(value.text);
      i += found.length - 1;
    } else if (c === "`") return undefined;
    else if (quote) add(c);
    else if (c === "~" && i === 0 && (text[1] === "/" || text.length === 1)) {
      const home = scope.vars.get("HOME");
      if (!home) return undefined;
      add(home.text);
    } else if (/[\s<>|&();]/.test(c)) return undefined;
    else {
      const group = text.slice(i).match(/^(?:\{[^{}\s'"$]*,[^{}\s'"$]*\}|\[[^\]\s/'"$]+\])/);
      if (group) {
        addPattern(group[0]);
        i += group[0].length - 1;
      } else if (c === "*" || c === "?") addPattern(c);
      else add(c);
    }
    if (literal.length > MAX_VALUE_CHARS) return undefined;
  }
  if (quote) return undefined;
  return glob ? { text: pattern, glob } : { text: literal, glob };
}

export function readWord(node: ShellNode, scope: ShellScope): ShellWord | undefined {
  return readText(node.text, scope);
}

export function assignedValue(text: string, scope: ShellScope): ShellWord | undefined {
  const value = readText(text, scope);
  if (value?.glob && !/\$/.test(text)) return literalWord(value.text.replace(/\\(.)/g, "$1"));
  return value;
}

function normalizePath(path: string): string | undefined {
  if (!path.startsWith("/") || Array.from(path).some((char) => char.charCodeAt(0) < 32))
    return undefined;
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

export function resolveWord(
  word: ShellWord,
  cwd: ShellWord | undefined,
  aliases: Record<string, string>,
): ShellWord | undefined {
  if (!word.text) return undefined;
  let { text, glob } = word;
  if (!text.startsWith("/")) {
    if (!cwd) return undefined;
    glob ||= cwd.glob;
    const base = glob && !cwd.glob ? escapeGlob(cwd.text) : cwd.text;
    text = `${base}/${glob && !word.glob ? escapeGlob(text) : text}`;
  }
  const target = normalizePath(text);
  if (!target) return undefined;
  const alias = Object.keys(aliases)
    .sort((a, b) => b.length - a.length)
    .find((name) => target === name || target.startsWith(`${name}/`));
  const path = alias ? normalizePath(aliases[alias] + target.slice(alias.length)) : target;
  return path === undefined ? undefined : { text: path, glob };
}
