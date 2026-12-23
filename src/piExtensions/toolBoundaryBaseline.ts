import { basename } from "node:path";
import { parseShell, type ShellNode } from "./toolBoundaryParser.ts";
import { primaryGitRefusal } from "./toolBoundaryPrimaryGit.ts";
import { piToolPathSpellings } from "./toolBoundaryPiPaths.ts";
import {
  literalFallback,
  observeProtectedPath,
  scanProtectedLiterals,
  type BoundaryDecision,
  type ProtectedContext,
} from "./toolBoundaryProtected.ts";

type Word = { value?: string; raw: string; glob: boolean };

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
    : raw.slice(start + 2, end - 1).match(/^([A-Za-z_][A-Za-z_0-9]*)(?::-(.*))?$/s);
  return { expansion, length: end - start };
}

function word(raw: string, literals: Record<string, string>): Word {
  let quote = "",
    value = "",
    unresolved = false,
    glob = false;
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
    if (c === "~" && i === 0 && (!raw[i + 1] || raw[i + 1] === "/")) {
      value += literals.HOME || "~";
      continue;
    }
    if (c === "$" && raw[i + 1] !== "(") {
      const { expansion, length } = readParameterExpansion(raw, i);
      if (!expansion) {
        unresolved = true;
        continue;
      }
      const bound = literals[expansion[1]];
      const replacement =
        bound || (expansion[2] !== undefined ? word(expansion[2], literals).value : bound);
      if (replacement === undefined) unresolved = true;
      else value += replacement;
      i += length - 1;
      continue;
    }
    if (c === "`" || (c === "$" && raw[i + 1] === "(")) unresolved = true;
    if (!quote && /[*?[]/.test(c)) glob = true;
    value += c;
  }
  return { raw, value: unresolved || quote ? undefined : value, glob };
}
const wordTypes = new Set([
  "word",
  "number",
  "string",
  "raw_string",
  "concatenation",
  "simple_expansion",
  "expansion",
  "command_name",
]);
const displayOptions = new Set(["--bullet", "--note"]);
const pathOptions = new Set([
  "-C",
  "--git-dir",
  "--work-tree",
  "-f",
  "--file",
  "--files-from",
  "--ignore-file",
  "-o",
  "--output",
  "--output-file",
  "--directory",
  "--include-from",
  "--exclude-from",
]);
const dataOptions = new Set([
  "--max-depth",
  "--maxdepth",
  "--max-count",
  "--max-columns",
  "--color",
  "--glob",
  "-g",
  "--iglob",
  "--type",
  "-t",
  "--type-add",
  "--exclude",
  "--include",
  "--context",
  "-A",
  "-B",
  "-m",
]);
const pathLooking = (s: string) =>
  s.startsWith("/") || s.startsWith("~") || s.includes("/") || /^\$/.test(s);
const opaque = (name: string) => /^(?:python[\d.]*|node|ruby|perl|osascript)$/.test(name);
type State = { cwd: string; cwdKnown: boolean; literals: Record<string, string> };
const gitLiteral = (node: ShellNode, state: State) => {
  const parsed = word(node.text, state.literals);
  return wordTypes.has(node.type) && !parsed.glob ? parsed.value : undefined;
};
function traverses(family: string, values: string[]): boolean {
  if (["find", "du", "tree", "mdfind", "fd", "rsync"].includes(family)) return true;
  if (family === "rg")
    return !values.some(
      (v, i) => v === "--max-depth=1" || (v === "--max-depth" && values[i + 1] === "1"),
    );
  return (
    ["grep", "ls", "cp"].includes(family) &&
    values.some(
      (v) =>
        /^-[^-]*[rR]/.test(v) ||
        ["--recursive", "--archive", "--directories=recurse"].includes(v) ||
        (family === "cp" && /^-[^-]*a/.test(v)),
    )
  );
}

export async function decideBaselineBash(
  command: string,
  context: ProtectedContext,
  parserRoot?: string,
  recursion = 0,
  cwdKnown = true,
): Promise<BoundaryDecision> {
  if (recursion > 8) return literalFallback(command, context, "nested-shell-limit");
  const parsed = await parseShell(command, parserRoot);
  if (parsed.outcome !== "parsed") return literalFallback(command, context, parsed.reasonCode);
  let result: BoundaryDecision = { action: "allow" };
  const save = (value: BoundaryDecision) => {
    if (value.action === "block" || (value.fallback && result.action === "allow")) result = value;
  };
  const scoped = (state: State) => ({ ...context, cwd: state.cwd, literals: state.literals });
  const operand = (node: ShellNode, state: State, traversal = false) => {
    const w = word(node.text, state.literals);
    if (w.value === undefined) {
      save(scanProtectedLiterals(w.raw, scoped(state)));
      return;
    }
    const staticPart = w.value.split(/[*?[]/, 1)[0];
    const prefix = w.glob
      ? staticPart.slice(0, staticPart.lastIndexOf("/")) || (w.value.startsWith("/") ? "/" : ".")
      : w.value;
    save(observeProtectedPath(prefix, scoped(state), traversal, w.glob));
  };
  const assignment = (node: ShellNode, state: State) => {
    const name = node.children.find((n) => n.type === "variable_name")?.text;
    if (!name) return;
    const value = word(node.text.slice(node.text.indexOf("=") + 1), state.literals).value;
    if (value === undefined) delete state.literals[name];
    else state.literals[name] = value;
  };
  async function programOption(
    family: string,
    args: ShellNode[],
    values: string[],
    i: number,
    local: State,
  ): Promise<{ index: number; pattern?: true } | undefined> {
    const arg = values[i];
    if (["bash", "sh"].includes(family) && /^-[^-]*c/.test(arg) && args[i + 1]) {
      const code = word(args[++i].text, local.literals).value;
      save(
        code === undefined
          ? scanProtectedLiterals(args[i].text, scoped(local))
          : await decideBaselineBash(
              code,
              scoped(local),
              parserRoot,
              recursion + 1,
              local.cwdKnown,
            ),
      );
      return { index: i };
    }
    if (opaque(family) && ["-c", "-e", "--eval", "-p"].includes(arg) && args[i + 1]) {
      save(
        scanProtectedLiterals(
          word(args[++i].text, local.literals).value || args[i].text,
          scoped(local),
        ),
      );
      return { index: i };
    }
    if (opaque(family) && /^(?:--eval=|-[cep]).+/.test(arg)) {
      save(scanProtectedLiterals(arg, scoped(local)));
      return { index: i };
    }
    if (!["grep", "rg", "sed", "awk"].includes(family)) return;
    if (["-e", "--regexp", "--expression"].includes(arg)) {
      if (args[i + 1] && ["sed", "awk"].includes(family))
        save(
          scanProtectedLiterals(
            word(args[i + 1].text, local.literals).value || args[i + 1].text,
            scoped(local),
          ),
        );
      return { index: i + 1, pattern: true };
    }
    if (/^(?:-e.|--(?:regexp|expression)=)/.test(arg)) {
      if (["sed", "awk"].includes(family)) save(scanProtectedLiterals(arg, scoped(local)));
      return { index: i, pattern: true };
    }
  }
  function pathOption(
    family: string,
    args: ShellNode[],
    values: string[],
    i: number,
    local: State,
  ): { index: number; pattern?: true } | undefined {
    const arg = values[i],
      node = args[i];
    const traceData = family === "pivan-harness" && values[0] === "trace" && values[1] === "append";
    if (traceData && displayOptions.has(arg)) return { index: i + 1 };
    if (traceData && [...displayOptions].some((option) => arg.startsWith(`${option}=`)))
      return { index: i };
    if (["pgrep", "pkill"].includes(family) && arg === "-f") return { index: i };
    if (pathOptions.has(arg) && args[i + 1]) {
      const target = args[++i];
      operand(target, local);
      if (family === "git" && arg === "-C") {
        const value = word(target.text, local.literals).value;
        if (value) local.cwd = value.startsWith("/") ? value : `${local.cwd}/${value}`;
      }
      return {
        index: i,
        ...(["grep", "rg", "sed", "awk"].includes(family) && ["-f", "--file"].includes(arg)
          ? { pattern: true as const }
          : {}),
      };
    }
    if (/^--[^=]+=/.test(arg)) {
      const [option] = arg.split("=", 1);
      if (
        pathOptions.has(option) ||
        (!dataOptions.has(option) && pathLooking(arg.slice(arg.indexOf("=") + 1)))
      )
        operand({ ...node, text: node.text.slice(node.text.indexOf("=") + 1) }, local);
      return { index: i };
    }
    if (arg.startsWith("-")) {
      if (
        (dataOptions.has(arg) && !["ls", "wc"].includes(family)) ||
        (["head", "tail"].includes(family) && ["-n", "-c"].includes(arg)) ||
        (family === "awk" && ["-v", "-F"].includes(arg))
      )
        i++;
      return { index: i };
    }
  }
  async function invocation(node: ShellNode, state: State) {
    const local = { ...state, literals: { ...state.literals } };
    for (const child of node.children.filter((n) => n.type === "variable_assignment"))
      assignment(child, local);
    const nodes = node.children.filter((n) => wordTypes.has(n.type));
    if (!nodes.length) return;
    const family = basename(word(nodes[0].text, local.literals).value || "");
    if (pathLooking(nodes[0].text)) operand(nodes[0], local);
    const args = nodes.slice(1),
      values = args.map((n) => word(n.text, local.literals).value || n.text);
    const recursive = traverses(family, values);
    let pattern = family === "rg" && values.includes("--files"),
      endOptions = false,
      positional = 0,
      findExpression = false;
    let mdfindRoot = false;
    const files: ShellNode[] = [];
    for (let i = 0; i < args.length; i++) {
      const arg = values[i],
        n = args[i];
      if (["printf", "echo"].includes(family)) continue;
      if (!endOptions && arg === "--") {
        endOptions = true;
        continue;
      }
      const program = !endOptions ? await programOption(family, args, values, i, local) : undefined;
      if (program) {
        i = program.index;
        pattern ||= !!program.pattern;
        continue;
      }
      if (family === "mdfind") {
        if (arg === "-onlyin" && args[i + 1]) {
          operand(args[++i], local, true);
          mdfindRoot = true;
        }
        continue;
      }
      if (family === "fd" && !pattern && !arg.startsWith("-")) {
        pattern = true;
        continue;
      }
      if (family === "find" && arg.startsWith("-")) findExpression = true;
      if (family === "find" && findExpression) {
        if (
          [
            "-name",
            "-iname",
            "-path",
            "-ipath",
            "-regex",
            "-iregex",
            "-type",
            "-maxdepth",
            "-mindepth",
          ].includes(arg)
        )
          i++;
        else if (pathLooking(arg)) operand(n, local);
        continue;
      }
      const option = !endOptions ? pathOption(family, args, values, i, local) : undefined;
      if (option) {
        i = option.index;
        pattern ||= !!option.pattern;
        continue;
      }
      if (["grep", "rg", "sed", "awk"].includes(family) && !pattern) {
        pattern = true;
        if (["sed", "awk"].includes(family))
          save(scanProtectedLiterals(word(n.text, local.literals).value || n.text, scoped(local)));
        continue;
      }
      if (family === "git" && !endOptions) {
        if (pathLooking(arg) && !/[~^]/.test(arg)) files.push(n);
        continue;
      }
      if (family === "pgrep" || family === "pkill") continue;
      if (
        [
          "cd",
          "pushd",
          "ls",
          "cat",
          "head",
          "tail",
          "wc",
          "grep",
          "rg",
          "sed",
          "awk",
          "find",
          "du",
          "tree",
          "fd",
          "mdfind",
          "cp",
          "rsync",
          "mv",
          "rm",
          "touch",
          "mkdir",
        ].includes(family) ||
        pathLooking(arg)
      ) {
        files.push(n);
        positional++;
      }
    }
    for (const file of files)
      operand(
        file,
        local,
        recursive && (!(family === "cp" || family === "rsync") || file !== files.at(-1)),
      );
    if (!positional && ["find", "rg", "grep", "du", "tree", "ls", "fd"].includes(family))
      save(observeProtectedPath(local.cwd, scoped(local), recursive));
    if (family === "mdfind" && !mdfindRoot) save(observeProtectedPath("/", scoped(local), true));
    await invocationEffects(node, family, files, state, local);
  }
  async function invocationEffects(
    node: ShellNode,
    family: string,
    files: ShellNode[],
    state: State,
    local: State,
  ) {
    if (family === "git" && result.action !== "block" && context.repositoriesRoot) {
      const nameIndex = node.children.findIndex((child) => child.type === "command_name");
      const gitArgs = node.children
        .slice(nameIndex + 1)
        .filter((child) => child.named && !child.type.endsWith("redirect"));
      save(
        primaryGitRefusal(
          gitArgs.map((arg) => gitLiteral(arg, local)),
          state.cwdKnown ? state.cwd : undefined,
          context,
        ),
      );
    }
    if (["cd", "pushd"].includes(family)) {
      const target = files[0]
        ? word(files[0].text, local.literals).value
        : family === "cd"
          ? local.literals.HOME
          : undefined;
      const knownTarget = files[0]
        ? gitLiteral(files[0], local)
        : node.children.filter((child) => wordTypes.has(child.type)).length === 1
          ? target
          : undefined;
      state.cwdKnown = !!knownTarget && (knownTarget.startsWith("/") || state.cwdKnown);
      if (target) state.cwd = target.startsWith("/") ? target : `${state.cwd}/${target}`;
    }
    if (opaque(family))
      for (const child of node.children)
        if (child.type === "herestring_redirect")
          save(scanProtectedLiterals(child.text, scoped(local)));
    for (const child of node.children)
      if (child.type !== "variable_assignment") await nested(child, local);
  }
  async function nested(node: ShellNode, state: State): Promise<void> {
    if (["command_substitution", "process_substitution"].includes(node.type)) {
      await walk(node, { ...state, literals: { ...state.literals } });
      return;
    }
    for (const child of node.children) await nested(child, state);
  }
  async function walk(node: ShellNode, state: State): Promise<void> {
    if (result.action === "block") return;
    if (node.type === "comment") return;
    if (node.type === "command") {
      await invocation(node, state);
      return;
    }
    if (node.type === "variable_assignment") {
      assignment(node, state);
      await nested(node, state);
      return;
    }
    if (node.type === "file_redirect") {
      const target = node.children.filter((n) => wordTypes.has(n.type)).at(-1);
      if (target) operand(target, state);
      await nested(node, state);
      return;
    }
    if (["heredoc_redirect", "herestring_redirect"].includes(node.type)) {
      await nested(node, state);
      return;
    }
    if (node.type === "redirected_statement") {
      const consumer = (n: ShellNode): ShellNode | undefined => {
        if (n.type === "command") return n;
        for (const child of [...n.children].reverse()) {
          if (child.type.endsWith("redirect")) continue;
          const found = consumer(child);
          if (found) return found;
        }
      };
      const target = consumer(node);
      const isOpaque =
        !!target &&
        opaque(
          basename(
            word(target.children.find((n) => n.type === "command_name")?.text || "", state.literals)
              .value || "",
          ),
        );
      if (isOpaque) {
        const scanBodies = (n: ShellNode) => {
          if (["heredoc_body", "herestring_redirect"].includes(n.type))
            save(scanProtectedLiterals(n.text, scoped(state)));
          else for (const child of n.children) scanBodies(child);
        };
        scanBodies(node);
      }
    }
    if (
      [
        "subshell",
        "function_definition",
        "pipeline",
        "command_substitution",
        "process_substitution",
      ].includes(node.type)
    )
      state = { ...state, literals: { ...state.literals } };
    for (const child of node.children.filter((n) => n.named))
      await walk(
        child,
        node.type === "pipeline" ? { ...state, literals: { ...state.literals } } : state,
      );
  }
  await walk(parsed.root, {
    cwd: context.cwd,
    cwdKnown,
    literals: { HOME: context.home || "", ...context.literals },
  });
  return result;
}
export async function decideBaselineTool(
  toolName: string,
  input: unknown,
  context: ProtectedContext,
  parserRoot?: string,
): Promise<BoundaryDecision> {
  const fields = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  if (toolName === "bash")
    return typeof fields.command === "string"
      ? decideBaselineBash(fields.command, context, parserRoot)
      : { action: "allow" };
  if (!["read", "write", "edit", "ls", "grep", "find"].includes(toolName))
    return { action: "allow" };
  const raw = fields.path ?? (["ls", "grep", "find"].includes(toolName) ? "." : undefined);
  if (typeof raw !== "string" || !raw) return { action: "allow" };
  const { resolve } = await import("node:path");
  for (const spelling of piToolPathSpellings(toolName, raw)) {
    const path = resolve(context.cwd, spelling.replace(/^~(?=\/|$)/, context.home || "~"));
    const decision = observeProtectedPath(path, context, ["grep", "find"].includes(toolName));
    if (decision.action === "block") return decision;
  }
  return { action: "allow" };
}
