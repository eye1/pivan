import { basename, isAbsolute } from "node:path";
import type { BoundBashContext } from "./toolBoundaryContext.ts";
import {
  parseShell,
  staticWord,
  UNRESOLVED_LITERAL,
  type ShellNode,
} from "./toolBoundaryParser.ts";
import type { PathObserver, PathOutcome } from "./toolBoundaryPaths.ts";

export type GuardDecision = {
  outcome: "permitted" | "forbidden" | "unknown";
  reasonCode: string;
  commandFamilies: string[];
  syntaxSupported: boolean;
  contextCompleteness: "complete" | "partial" | "missing";
};
export type PolicyContext = BoundBashContext & {
  observe: PathObserver;
  trustedExecutable(name: string, cwd: string, env: BoundBashContext["env"]): boolean;
  gitConfigAudited?: boolean;
};
type Operand = [string, "read" | "traverse" | "cwd"];
type Semantics = { paths: Operand[]; unknownCode?: string; nextCwd?: string };
type Evaluation = { value: GuardDecision; cwd: string };
const families = new Set([
  "pwd",
  "printf",
  "cd",
  "ls",
  "grep",
  "rg",
  "head",
  "tail",
  "wc",
  "find",
  "git",
]);
const utilityFlags: Record<string, string[]> = {
  ls: ["-a", "-A", "-l", "-d", "-1", "-h"],
  grep: ["-n", "-i", "-F", "-v", "-c", "-l"],
  rg: ["-n", "-i", "-F", "-l", "--hidden", "--no-ignore", "--no-config"],
  head: [],
  tail: [],
  wc: ["-l", "-w", "-c", "-m"],
};
export function decision(
  outcome: GuardDecision["outcome"],
  reasonCode: string,
  commandFamilies: string[] = [],
  syntaxSupported = true,
  contextCompleteness: GuardDecision["contextCompleteness"] = "complete",
): GuardDecision {
  return {
    outcome,
    reasonCode,
    commandFamilies: [...new Set(commandFamilies)],
    syntaxSupported,
    contextCompleteness,
  };
}
function combine(values: GuardDecision[]): GuardDecision {
  const winner =
    values.find((v) => v.outcome === "forbidden") ||
    values.find((v) => v.outcome === "unknown") ||
    decision("permitted", "supported");
  return {
    ...winner,
    commandFamilies: [...new Set(values.flatMap((v) => v.commandFamilies))],
    syntaxSupported: values.every((v) => v.syntaxSupported),
    contextCompleteness: values.every((v) => v.contextCompleteness === "complete")
      ? "complete"
      : "partial",
  };
}
const hasCd = (node: ShellNode, literals: Record<string, string>): boolean =>
  (node.type === "command" &&
    node.children.some((c) => c.type === "command_name" && staticWord(c, literals) === "cd")) ||
  node.children.some((child) => hasCd(child, literals));

function findSemantics(args: string[]): Semantics {
  let i = args[0] === "-P" ? 1 : 0;
  const roots: string[] = [];
  while (i < args.length && !args[i].startsWith("-")) roots.push(args[i++]);
  const paths: Operand[] = (roots.length ? roots : ["."]).map((root) => [root, "traverse"]);
  for (; i < args.length; i++) {
    const option = args[i];
    if (option === "-print") continue;
    const value = args[++i];
    if (["-maxdepth", "-mindepth"].includes(option) && /^\d{1,6}$/.test(value || "")) continue;
    if (option === "-type" && ["f", "d", "l"].includes(value)) continue;
    if (["-name", "-path"].includes(option) && value !== undefined) continue;
    return {
      paths,
      unknownCode: [
        "-exec",
        "-execdir",
        "-ok",
        "-okdir",
        "-delete",
        "-fprint",
        "-fprintf",
      ].includes(option)
        ? "find-effect-unsupported"
        : "option-unsupported",
    };
  }
  return { paths };
}

function gitSemantics(args: string[], cwd: string, context: PolicyContext): Semantics {
  let i = 0;
  let gitCwd = cwd;
  const paths: Operand[] = [];
  while (args[i] === "-C" && args[i + 1]) {
    const target = args[i + 1];
    gitCwd = isAbsolute(target) ? target : `${gitCwd}/${target}`;
    paths.push([gitCwd, "cwd"]);
    i += 2;
  }
  const subcommand = args[i++];
  let unknownCode = ["status", "diff"].includes(subcommand) ? undefined : "git-command-unsupported";
  let afterDash = false;
  for (; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      afterDash = true;
      continue;
    }
    if (afterDash && !/[:*?[\]{}]/.test(arg)) {
      paths.push([isAbsolute(arg) ? arg : `${gitCwd}/${arg}`, "read"]);
      continue;
    }
    const allowed =
      subcommand === "status"
        ? ["--short", "--porcelain=v1", "--untracked-files=no"]
        : ["--stat", "--name-only", "--no-ext-diff", "--no-textconv"];
    if (!allowed.includes(arg)) unknownCode = "git-option-or-revision";
  }
  paths.push([gitCwd, "traverse"]);
  const ambient = Object.entries(context.env).some(
    ([name, value]) =>
      value && name.startsWith("GIT_") && !(name === "GIT_OPTIONAL_LOCKS" && value === "0"),
  );
  if (!context.gitConfigAudited || ambient) unknownCode ||= "git-config-unresolved";
  return { paths, unknownCode };
}

function utilitySemantics(family: string, args: string[], env: BoundBashContext["env"]): Semantics {
  const files: string[] = [];
  let endOptions = false;
  let patternSeen = false;
  let unknownCode: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!endOptions && arg === "--") {
      endOptions = true;
      continue;
    }
    if (!endOptions && utilityFlags[family].includes(arg)) continue;
    if (
      !endOptions &&
      ["grep", "rg"].includes(family) &&
      arg === "-e" &&
      args[i + 1] !== undefined
    ) {
      patternSeen = true;
      i++;
      continue;
    }
    if (
      !endOptions &&
      ["head", "tail"].includes(family) &&
      ["-n", "-c"].includes(arg) &&
      /^\d{1,8}$/.test(args[i + 1] || "")
    ) {
      i++;
      continue;
    }
    if (
      !endOptions &&
      family === "rg" &&
      ["--max-count", "--max-columns"].includes(arg) &&
      /^\d{1,8}$/.test(args[i + 1] || "")
    ) {
      i++;
      continue;
    }
    if (!endOptions && family === "rg" && arg === "--color" && args[i + 1] === "never") {
      i++;
      continue;
    }
    if (!endOptions && arg.startsWith("-") && arg !== "-") {
      unknownCode = "option-unsupported";
      break;
    }
    if (["grep", "rg"].includes(family) && !patternSeen) {
      patternSeen = true;
      continue;
    }
    files.push(arg);
  }
  if (["grep", "rg"].includes(family) && !patternSeen) unknownCode = "pattern-missing";
  if (family === "grep" && env.GREP_OPTIONS) unknownCode = "utility-config";
  if (family === "rg" && (!args.includes("--no-config") || !args.includes("--no-ignore")))
    unknownCode = "utility-config";
  const selected = files.length ? files : ["ls", "rg"].includes(family) ? ["."] : [];
  const paths: Operand[] = selected
    .filter((file) => family === "ls" || file !== "-")
    .map((file) => [file, "read"]);
  return { paths, unknownCode };
}

function invocationSemantics(
  family: string,
  args: string[],
  cwd: string,
  context: PolicyContext,
): Semantics {
  if (family === "pwd")
    return {
      paths: [],
      unknownCode:
        args.length && !(args.length === 1 && args[0] === "-P") ? "option-unsupported" : undefined,
    };
  if (family === "printf") {
    const format = args[0];
    return {
      paths: [],
      unknownCode:
        !format || format.startsWith("-") || /%(?!%|s)|\\(?![nrt\\])/.test(format)
          ? "printf-format"
          : undefined,
    };
  }
  if (family === "cd") {
    const operand = args.slice(1);
    if (
      args[0] !== "-P" ||
      operand.length !== 1 ||
      operand[0].startsWith("-") ||
      context.env.CDPATH
    )
      return { paths: [], unknownCode: "cwd-unsupported" };
    return {
      paths: [[operand[0], "cwd"]],
      nextCwd: isAbsolute(operand[0]) ? operand[0] : `${cwd}/${operand[0]}`,
    };
  }
  if (family === "find") return findSemantics(args);
  if (family === "git") return gitSemantics(args, cwd, context);
  return utilitySemantics(family, args, context.env);
}

function commandEvaluation(node: ShellNode, context: PolicyContext, cwd: string): Evaluation {
  const unsupported = (): Evaluation => ({
    value: decision("unknown", "syntax-unsupported", [], false),
    cwd,
  });
  const wordTypes = [
    "command_name",
    "word",
    "number",
    "string",
    "raw_string",
    "concatenation",
    "simple_expansion",
    "expansion",
  ];
  if (node.type !== "command" || node.children.some((n) => !n.named || !wordTypes.includes(n.type)))
    return unsupported();
  const words = node.children.map((child) => staticWord(child, context.literals));
  if (!words.length || words.some((word) => word === undefined)) return unsupported();
  if (words.some((word) => word === UNRESOLVED_LITERAL)) {
    const family =
      typeof words[0] === "string" && families.has(basename(words[0]))
        ? basename(words[0])
        : "other";
    return {
      value: decision("unknown", "literal-binding-unresolved", [family], true, "partial"),
      cwd,
    };
  }
  const [executable, ...args] = words as string[];
  const family = basename(executable);
  const done = (outcome: GuardDecision["outcome"], code: string, nextCwd = cwd): Evaluation => ({
    value: decision(outcome, code, [family]),
    cwd: nextCwd,
  });
  if (!families.has(family))
    return { value: decision("unknown", "command-unsupported", ["other"]), cwd };
  const semantics = invocationSemantics(family, args, cwd, context);
  const paths: Operand[] = [[cwd, "cwd"], ...semantics.paths];
  const scoped = combine(
    paths.map(([path, role]) => decision(context.observe(path, cwd, role), "path-scope", [family])),
  );
  if (scoped.outcome === "forbidden") return done("forbidden", "path-outside-scope");
  if (semantics.unknownCode) return done("unknown", semantics.unknownCode);
  if (scoped.outcome === "unknown") return done("unknown", "path-unresolved");
  if (!context.trustedExecutable(executable, cwd, context.env))
    return done("unknown", "executable-untrusted");
  return done("permitted", "supported", semantics.nextCwd);
}

export async function classifyBash(
  command: string,
  context: PolicyContext | undefined,
  parserRoot?: string,
): Promise<GuardDecision> {
  const parsed = await parseShell(command, parserRoot);
  if (parsed.outcome !== "parsed")
    return decision("unknown", parsed.reasonCode, [], false, context ? "complete" : "missing");
  const observed: PolicyContext = context || {
    command,
    cwd: "",
    env: {},
    literals: {},
    observationTime: "",
    observe: () => "unknown" as PathOutcome,
    trustedExecutable: () => false,
  };
  function walk(node: ShellNode, cwd: string): Evaluation {
    const unsupported = (): Evaluation => ({
      value: decision("unknown", "syntax-unsupported", [], false),
      cwd,
    });
    if (node.type === "comment") return { value: decision("permitted", "comment"), cwd };
    if (!["program", "list", "pipeline"].includes(node.type))
      return commandEvaluation(node, observed, cwd);
    const commands = node.children.filter((child) => child.named && child.type !== "comment");
    const tokens = node.children.filter((child) => !child.named).map((child) => child.type);
    const allowedTokens = node.type === "list" ? ["&&"] : node.type === "pipeline" ? ["|"] : [";"];
    if (tokens.some((token) => !allowedTokens.includes(token)) || !commands.length)
      return unsupported();
    if (node.type === "pipeline" && commands.some((child) => hasCd(child, observed.literals)))
      return unsupported();
    if (
      node.type === "program" &&
      commands.slice(0, -1).some((child) => hasCd(child, observed.literals))
    )
      return unsupported();
    let current = cwd;
    const results = commands.map((child) => {
      const result = walk(child, current);
      if (node.type === "list") current = result.cwd;
      return result.value;
    });
    return { value: combine(results), cwd: current };
  }
  const result = walk(parsed.root, observed.cwd).value;
  return context
    ? result
    : {
        ...result,
        outcome: "unknown",
        reasonCode: result.syntaxSupported ? "historical-context-missing" : result.reasonCode,
        contextCompleteness: "missing",
      };
}
