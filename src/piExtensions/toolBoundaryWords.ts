import { posix } from "node:path";

export type Word = { value?: string; raw: string; glob: boolean };

function constructEnd(raw: string, i: number): number {
  if (raw[i] === "\\") return i + 1;
  let open = i;
  if ("$<>".includes(raw[i]) && raw[i + 1] === "(") open++;
  else if (raw[i] === "$" && (raw[i + 1] === "{" || raw[i + 1] === "'")) open++;
  else if (!"'\"`(".includes(raw[i])) return i;
  const close = raw[open] === "(" ? ")" : raw[open] === "{" ? "}" : raw[open];
  for (let j = open + 1; j < raw.length; j++) {
    if (raw[j] === close) return j;
    if (close === ")" || close === "}") j = constructEnd(raw, j);
    else if (raw[j] === "\\" && raw[i] !== "'") j++;
  }
  return raw.length;
}

type BraceGroup = { start: number; end: number; commas: number[]; range: RegExpMatchArray | null };

function firstBraceGroup(raw: string): BraceGroup | undefined {
  const open: { start: number; commas: number[] }[] = [];
  let found: BraceGroup | undefined;
  for (let i = 0; i < raw.length; i++) {
    const last = constructEnd(raw, i);
    if (last !== i) i = last;
    else if (raw[i] === "{") open.push({ start: i, commas: [] });
    else if (raw[i] === ",") open.at(-1)?.commas.push(i);
    else if (raw[i] === "}") {
      const group = open.pop();
      if (!group || (found && found.start < group.start)) continue;
      const range = raw
        .slice(group.start + 1, i)
        .match(/^(?:(-?\d+)\.\.(-?\d+)|([A-Za-z])\.\.([A-Za-z]))$/);
      if (group.commas.length || range) found = { ...group, end: i, range };
    }
  }
  return found;
}

function alternatives(raw: string, group: BraceGroup, limit: number): string[] | undefined {
  const { start, end, commas, range } = group;
  if (!range) {
    const cuts = [start, ...commas, end];
    return cuts.slice(1).map((cut, i) => raw.slice(cuts[i] + 1, cut));
  }
  const numeric = range[1] !== undefined;
  const from = numeric ? Number(range[1]) : range[3].charCodeAt(0);
  const to = numeric ? Number(range[2]) : range[4].charCodeAt(0);
  const count = Math.abs(to - from) + 1;
  const item = (_: unknown, i: number) => {
    const code = from + (to > from ? i : -i);
    return numeric ? String(code) : String.fromCharCode(code);
  };
  return count <= limit ? Array.from({ length: count }, item) : undefined;
}

export function expandBraces(raw: string, limit: number): { words: string[]; capped?: boolean } {
  const first = firstBraceGroup(raw);
  if (!first) return { words: [raw] };
  const words: string[] = [];
  const add = (text: string, depth: number): boolean => {
    const group = firstBraceGroup(text);
    if (!group) {
      if (text) words.push(text);
      return words.length <= limit;
    }
    const parts = depth < 16 && alternatives(text, group, limit);
    return (
      !!parts &&
      parts.every((part) =>
        add(text.slice(0, group.start) + part + text.slice(group.end + 1), depth + 1),
      )
    );
  };
  return add(raw, 0) ? { words } : { words: [`${raw.slice(0, first.start)}*`], capped: true };
}

const ansiEscapes: Record<string, string> = {
  a: "\x07",
  b: "\b",
  e: "\x1b",
  E: "\x1b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  "'": "'",
  '"': '"',
  "?": "?",
};
const decodeAnsiC = (text: string) =>
  text
    .replace(
      /\\(?:([0-7]{1,3})|x([\dA-Fa-f]{1,2})|u([\dA-Fa-f]{1,4})|U([\dA-Fa-f]{1,8})|c([^])|([^]))/g,
      (all, octal, hex, short, long, control, other) => {
        if (control) return String.fromCharCode(control.charCodeAt(0) & 31);
        if (other) return ansiEscapes[other] ?? all;
        const code = octal ? parseInt(octal, 8) & 255 : parseInt(hex || short || long, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      },
    )
    .split("\0", 1)[0];

function readParameterExpansion(raw: string, start: number) {
  if (raw[start + 1] !== "{") {
    const expansion = raw.slice(start + 1).match(/^([A-Za-z_][A-Za-z_0-9]*)/);
    return { expansion, length: (expansion?.[0].length || 0) + 1 };
  }
  let end = start + 2;
  let depth = 1;
  for (; end < raw.length && depth; end++) {
    if (raw[end] === "{" && raw[end - 1] === "$") depth++;
    if (raw[end] === "}") depth--;
  }
  const expansion = depth
    ? null
    : raw.slice(start + 2, end - 1).match(/^([A-Za-z_][A-Za-z_0-9]*)(?:(:?[-=?+]|%%?|##?)(.*))?$/s);
  return { expansion, length: end - start };
}

function parameterValue(
  [, name, operator, argument]: RegExpMatchArray,
  literals: Record<string, string>,
): string | undefined {
  const bound = Object.prototype.hasOwnProperty.call(literals, name) ? literals[name] : undefined;
  if (operator === undefined) return bound;
  const other = () => word(argument, literals).value;
  if (operator === ":-") return bound || other();
  if (bound === undefined) return undefined;
  if (operator === ":=") return bound || other();
  if (operator.endsWith("+")) return operator === ":+" && !bound ? "" : other();
  if (/[-=?]$/.test(operator)) return bound;
  const cut = other();
  if (cut === undefined || /[*?[]/.test(cut)) return undefined;
  if (operator[0] === "#") return bound.startsWith(cut) ? bound.slice(cut.length) : bound;
  return bound.endsWith(cut) ? bound.slice(0, bound.length - cut.length) : bound;
}

function tildeValue(name: string | undefined, literals: Record<string, string>) {
  const home = literals.HOME;
  if (!name) return home || "~";
  if (name === "+") return literals.PWD;
  return home && posix.basename(home) === name ? home : `/Users/${name}`;
}

export function word(raw: string, literals: Record<string, string>): Word {
  let quote = "",
    value = "",
    unresolved = false,
    glob = false;
  const append = (text: string | undefined) => {
    if (text === undefined) unresolved = true;
    else value += text;
  };
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "'" && quote !== '"') {
      quote = quote === "'" ? "" : "'";
      continue;
    }
    if (c === '"' && quote !== "'") {
      quote = quote === '"' ? "" : '"';
      continue;
    }
    if (quote === "'") {
      value += c;
      continue;
    }
    if (c === "\\") {
      const next = raw[++i];
      if (next !== "\n") value += next || "";
      continue;
    }
    if (c === "~" && i === 0) {
      const tilde = raw.match(/^~(\+|[A-Za-z][\w.-]*)?(?=\/|$)/);
      if (tilde) {
        append(tildeValue(tilde[1], literals));
        i = tilde[0].length - 1;
        continue;
      }
    }
    if (c === "$" && raw[i + 1] === "'" && !quote) {
      const end = constructEnd(raw, i);
      append(end < raw.length ? decodeAnsiC(raw.slice(i + 2, end)) : undefined);
      i = end;
      continue;
    }
    if (c === "$" && raw[i + 1] !== "(") {
      const { expansion, length } = readParameterExpansion(raw, i);
      if (!expansion) {
        unresolved = true;
        continue;
      }
      append(parameterValue(expansion, literals));
      i += length - 1;
      continue;
    }
    if (c === "`" || (c === "$" && raw[i + 1] === "(")) unresolved = true;
    if (!quote && /[*?[]/.test(c)) glob = true;
    value += c;
  }
  return { raw, value: unresolved || quote ? undefined : value, glob };
}
