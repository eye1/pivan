import type { ShellWord } from "./bashReadWords.ts";

export type BashReadStep =
  | { kind: "lines"; ranges: Array<[number, number | "$"]> }
  | { kind: "tail"; count: number }
  | { kind: "headBytes"; count: number }
  | { kind: "tailBytes"; count: number }
  | { kind: "fromByte"; byte: number }
  | { kind: "cut"; from: number; to: number | "$" }
  | { kind: "number"; blanks: boolean }
  | { kind: "section" };

export type BashReadCommand = "cat" | "nl" | "head" | "tail" | "sed" | "awk" | "cut" | "git show";

export type ReadCommand = {
  command: BashReadCommand;
  files: Array<ShellWord | undefined>;
  steps: BashReadStep[];
  joined: boolean;
};

const MAX_LINE = 100_000_000;
type Args = Array<ShellWord | undefined>;

function positive(text: string | undefined): number | undefined {
  if (!text || !/^\d{1,9}$/.test(text)) return undefined;
  const value = Number(text);
  return value >= 1 && value <= MAX_LINE ? value : undefined;
}

const literal = (word: ShellWord | undefined) => (word && !word.glob ? word.text : undefined);
const isOption = (word: ShellWord | undefined) =>
  !!word && word.text.startsWith("-") && word.text !== "-";

function operands(args: Args): Args | undefined {
  if (args.some(isOption)) return undefined;
  return args.filter((word) => word?.text !== "-");
}

function each(
  command: BashReadCommand,
  args: Args,
  steps: BashReadStep[],
): ReadCommand | undefined {
  const files = operands(args);
  return files && { command, files, steps, joined: false };
}

function joined(
  command: BashReadCommand,
  args: Args,
  steps: BashReadStep[],
): ReadCommand | undefined {
  const files = operands(args);
  return files && { command, files, steps, joined: true };
}

function cat(args: Args): ReadCommand | undefined {
  const numbered = literal(args[0]) === "-n";
  return each(
    "cat",
    numbered ? args.slice(1) : args,
    numbered ? [{ kind: "number", blanks: true }] : [],
  );
}

function nl(args: Args): ReadCommand | undefined {
  const all = literal(args[0]) === "-ba";
  return joined("nl", all ? args.slice(1) : args, [{ kind: "number", blanks: all }]);
}

function headOrTail(name: "head" | "tail", args: Args): ReadCommand | undefined {
  const head = name === "head";
  let step: BashReadStep = head
    ? { kind: "lines", ranges: [[1, 10]] }
    : { kind: "tail", count: 10 };
  const files: Args = [];
  for (let i = 0; i < args.length; i++) {
    const text = literal(args[i]);
    if (!isOption(args[i]) || text === undefined) {
      files.push(args[i]);
      continue;
    }
    if (text === "-q") continue;
    const match = text.match(/^-([nc])?(.*)$/);
    const unit = match?.[1] ?? "n";
    const value = match?.[1] && !match[2] ? literal(args[++i]) : match?.[2];
    const from = !head && value?.startsWith("+");
    const count = positive(head ? value : value?.replace(/^[+-]/, ""));
    if (count === undefined) return undefined;
    if (unit === "c")
      step = head
        ? { kind: "headBytes", count }
        : from
          ? { kind: "fromByte", byte: count }
          : { kind: "tailBytes", count };
    else if (head) step = { kind: "lines", ranges: [[1, count]] };
    else step = from ? { kind: "lines", ranges: [[count, "$"]] } : { kind: "tail", count };
  }
  return {
    command: name,
    files: files.filter((word) => word?.text !== "-"),
    steps: [step],
    joined: false,
  };
}

const SED_ADDRESS = String.raw`(\d+|\$|\/(?:\\.|[^/\\\n])*\/)`;
const SED_COMMAND = new RegExp(
  String.raw`[\s;]*${SED_ADDRESS}(?:\s*,\s*(\+\d+|${SED_ADDRESS.slice(1)})?\s*([pq])[ \t]*(?=;|\n|$)[\s;]*`,
  "y",
);

function sedStep(script: string): BashReadStep | undefined {
  const ranges: Array<[number, number | "$"]> = [];
  let section = false;
  SED_COMMAND.lastIndex = 0;
  while (SED_COMMAND.lastIndex < script.length) {
    const match = SED_COMMAND.exec(script);
    if (!match) return undefined;
    const [, first, last, action] = match;
    if (action === "q") continue;
    if (first.startsWith("/") || last?.startsWith("/") || last?.startsWith("+")) {
      if (!last) return undefined;
      section = true;
      continue;
    }
    const start = positive(first);
    const end = last === "$" ? "$" : last ? positive(last) : start;
    if (start === undefined || end === undefined || (end !== "$" && end < start)) return undefined;
    ranges.push([start, end]);
  }
  if (section) return { kind: "section" };
  return ranges.length ? { kind: "lines", ranges } : undefined;
}

function sed(args: Args): ReadCommand | undefined {
  let quiet = false;
  const scripts: string[] = [];
  let i = 0;
  for (; i < args.length && isOption(args[i]); i++) {
    const flags = literal(args[i])?.match(/^-([nEr]*)(e?)$/);
    if (!flags) return undefined;
    quiet ||= flags[1].includes("n");
    if (flags[2]) {
      const script = literal(args[++i]);
      if (script === undefined) return undefined;
      scripts.push(script);
    }
  }
  if (!scripts.length) {
    const script = literal(args[i++]);
    if (script === undefined) return undefined;
    scripts.push(script);
  }
  const step = quiet ? sedStep(scripts.join("\n")) : undefined;
  return step && joined("sed", args.slice(i), [step]);
}

function awkStep(program: string): BashReadStep | undefined {
  const condition = program.replace(/\{\s*print(?:\s+\$0)?\s*;?\s*\}\s*$/, "").trim();
  const span = condition.match(/^F?NR\s*==\s*(\d{1,9})\s*,\s*F?NR\s*==\s*(\d{1,9})$/);
  if (span && Number(span[2]) >= Number(span[1]))
    return { kind: "lines", ranges: [[Number(span[1]), Number(span[2])]] };
  let start = 1;
  let end: number | "$" = "$";
  for (const part of condition.split("&&")) {
    const match = part.trim().match(/^F?NR\s*(==|>=|<=|>|<)\s*(\d{1,9})$/);
    if (!match) return undefined;
    const [, operator, digits] = match;
    const value = Number(digits);
    if (operator === "==" || operator === ">=" || operator === ">")
      start = Math.max(start, operator === ">" ? value + 1 : value);
    if (operator === "==" || operator === "<=" || operator === "<") {
      const limit = operator === "<" ? value - 1 : value;
      end = end === "$" ? limit : Math.min(end, limit);
    }
  }
  return end !== "$" && end < start ? undefined : { kind: "lines", ranges: [[start, end]] };
}

function awk(args: Args): ReadCommand | undefined {
  const program = literal(args[0]);
  const step = program === undefined ? undefined : awkStep(program);
  return step && joined("awk", args.slice(1), [step]);
}

function cut(args: Args): ReadCommand | undefined {
  const flag = literal(args[0])?.match(/^-c(.*)$/);
  if (!flag) return undefined;
  const list = flag[1] || literal(args[1]);
  const range = list?.match(/^(\d*)(-?)(\d*)$/);
  if (!range || (!range[1] && !range[3])) return undefined;
  const from = range[1] ? positive(range[1]) : 1;
  const to = !range[2] ? from : range[3] ? positive(range[3]) : "$";
  if (from === undefined || to === undefined) return undefined;
  return each("cut", args.slice(flag[1] ? 1 : 2), [{ kind: "cut", from, to }]);
}

export function readCommand(name: string, args: Args): ReadCommand | undefined {
  switch (name) {
    case "cat":
      return cat(args);
    case "nl":
      return nl(args);
    case "head":
    case "tail":
      return headOrTail(name, args);
    case "sed":
      return sed(args);
    case "awk":
      return awk(args);
    case "cut":
      return cut(args);
    default:
      return undefined;
  }
}

export type GitShow = { directory: Args; objects: Array<{ object: string; path: string }> };

export function gitShow(args: Args): GitShow | undefined {
  const directory: Args = [];
  let i = 0;
  for (; i < args.length && isOption(args[i]); i++) {
    const option = literal(args[i]);
    if (option === "-C") directory.push(args[++i]);
    else if (option === "-c") i++;
    else if (option !== "--no-pager" && option !== "-P") return undefined;
  }
  if (literal(args[i]) !== "show") return undefined;
  const rest = args.slice(i + 1);
  if (rest.some((word) => literal(word) === "--")) return undefined;
  const objects = rest.flatMap((word) => {
    const object = literal(word);
    const path = object?.startsWith("-") ? undefined : object?.match(/^[^:\s]*:([^\n]+)$/)?.[1];
    return object !== undefined && path !== undefined ? [{ object, path }] : [];
  });
  return objects.length ? { directory, objects } : undefined;
}
