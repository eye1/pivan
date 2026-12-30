import type { ShellNode } from "./toolBoundaryParser.ts";
import {
  gitShow,
  readCommand,
  type BashReadCommand,
  type BashReadStep,
  type ReadCommand,
} from "./bashReadCommands.ts";
import {
  assignedValue,
  literalWord,
  readWord,
  resolveWord,
  type ShellScope,
  type ShellWord,
} from "./bashReadWords.ts";

export type { BashReadCommand, BashReadStep };
export type BashReadFilter = { id: number; steps: BashReadStep[] };
export type BashReadOperand = {
  path: string;
  glob: boolean;
  command: BashReadCommand;
  steps: BashReadStep[];
  filters: BashReadFilter[];
  conditional: boolean;
  git?: { directory: string; object: string };
};
export type BashReadContext = {
  cwd: string;
  literals: Record<string, string>;
  pathAliases?: Record<string, string>;
};

const MAX_OPERANDS_PER_COMMAND = 32;
const MAX_OPERANDS_PER_CALL = 256;
const MAX_LOOP_ITEMS = 64;
const MAX_VISITS = 4000;
const SEARCHES = new Set(["grep", "egrep", "fgrep", "rg"]);
const PRINTING_BLOCKS = new Set([
  "compound_statement",
  "subshell",
  "for_statement",
  "while_statement",
  "if_statement",
  "case_statement",
]);

type Flow = { silent: boolean; conditional: boolean; stdin?: ShellWord };
type Redirects = { silent: boolean; stdin?: ShellNode };
type RunRight = (right: ShellNode, next: Flow) => void;

const named = (node: ShellNode) => node.children.filter((child) => child.named);
const redirectedNode = (body: ShellNode, redirections: ShellNode[]): ShellNode => ({
  type: "redirected_statement",
  text: "",
  named: true,
  children: [body, ...redirections],
});
const isRedirect = (node: ShellNode) => node.type.endsWith("_redirect");

function redirects(nodes: ShellNode[]): Redirects {
  const result: Redirects = { silent: false };
  for (const node of nodes) {
    if (node.type !== "file_redirect") continue;
    const operator = node.children.find((child) => !child.named)?.type ?? "";
    const fd = node.children.find((child) => child.type === "file_descriptor")?.text;
    const target = named(node)
      .filter((child) => child.type !== "file_descriptor")
      .pop();
    if (operator === "<") {
      if (!fd || fd === "0") result.stdin = target;
      continue;
    }
    if (fd && fd !== "1" && !operator.startsWith("&")) continue;
    const text = target?.text ?? "";
    if (/^\/dev\/(stdout|stderr|tty)$/.test(text)) continue;
    if (operator === ">&" && /^[12]$/.test(text)) continue;
    result.silent = true;
  }
  return result;
}

function argumentNodes(command: ShellNode): ShellNode[] {
  const nodes = command.children.filter(
    (child) =>
      child.named &&
      !isRedirect(child) &&
      child.type !== "command_name" &&
      child.type !== "variable_assignment",
  );
  for (let i = 0; i + 1 < nodes.length; i++) {
    const [left, right] = [nodes[i], nodes[i + 1]];
    const text = left.text + right.text;
    if (!/(^|[^\\])\$$/.test(left.text) || !/^[A-Za-z_{]/.test(right.text)) continue;
    if (!command.text.includes(text)) continue;
    nodes.splice(i, 2, { type: "word", text, named: true, children: [] });
    i--;
  }
  return nodes;
}

function commandName(command: ShellNode, scope: ShellScope): string | undefined {
  const node = command.children.find((child) => child.type === "command_name");
  return node && readWord(node, scope)?.text;
}

function unwrap(stage: ShellNode): { node: ShellNode | undefined; silent: boolean } {
  if (stage.type !== "redirected_statement") return { node: stage, silent: false };
  const body = named(stage).find((child) => !isRedirect(child));
  return { node: body, silent: redirects(stage.children).silent };
}

export function recognizeBashReads(root: ShellNode, context: BashReadContext): BashReadOperand[] {
  if (root.type !== "program" || !context.cwd.startsWith("/")) return [];
  const aliases = context.pathAliases ?? {};
  const scope: ShellScope = {
    cwd: resolveWord(literalWord(context.cwd), undefined, {}),
    vars: new Map(
      Object.entries(context.literals).map(([name, value]) => [name, literalWord(value)]),
    ),
  };
  const result: BashReadOperand[] = [];
  let filterId = 0;
  let visits = 0;

  const snapshot = () => ({ cwd: scope.cwd, vars: new Map(scope.vars) });
  const restore = (saved: ShellScope) => {
    scope.cwd = saved.cwd;
    scope.vars = new Map(saved.vars);
  };
  const isolated = (run: () => void) => {
    const saved = snapshot();
    run();
    restore(saved);
  };
  const branches = (runs: Array<() => void>) => {
    const before = snapshot();
    const changedVars = new Set<string>();
    let movedCwd = false;
    for (const run of runs) {
      restore(before);
      run();
      movedCwd ||= scope.cwd?.text !== before.cwd?.text;
      for (const name of new Set([...before.vars.keys(), ...scope.vars.keys()]))
        if (scope.vars.get(name)?.text !== before.vars.get(name)?.text) changedVars.add(name);
    }
    restore(before);
    if (movedCwd) scope.cwd = undefined;
    for (const name of changedVars) scope.vars.delete(name);
  };

  const assign = (node: ShellNode) => {
    const name = node.children.find((child) => child.type === "variable_name")?.text;
    if (!name) return;
    const valueNode = named(node)[1];
    const appends = node.children.some((child) => !child.named && child.type === "+=");
    const value = valueNode ? assignedValue(valueNode.text, scope) : literalWord("");
    if (!value || appends) scope.vars.delete(name);
    else scope.vars.set(name, value);
  };
  const declare = (node: ShellNode) => {
    const exporting = node.children.some((child) => !child.named && child.type === "export");
    for (const child of named(node)) {
      if (exporting && child.type === "variable_assignment") assign(child);
      else if (!exporting) {
        const name =
          child.type === "variable_assignment"
            ? child.children.find((part) => part.type === "variable_name")?.text
            : child.text;
        if (name) scope.vars.delete(name);
      }
    }
  };

  const push = (operand: Omit<BashReadOperand, "filters">) => {
    if (result.length < MAX_OPERANDS_PER_CALL) result.push({ ...operand, filters: [] });
  };
  const addFilter = (from: number, steps: BashReadStep[]) => {
    if (!steps.length) return;
    const filter = { id: filterId++, steps };
    for (const operand of result.slice(from)) operand.filters.push(filter);
  };

  const addReads = (read: ReadCommand, flow: Flow) => {
    const files = read.files.length ? read.files : flow.stdin ? [flow.stdin] : [];
    if (files.length > MAX_OPERANDS_PER_COMMAND) return;
    const start = result.length;
    for (const file of files) {
      const path = file && resolveWord(file, scope.cwd, aliases);
      if (path)
        push({
          path: path.text,
          glob: path.glob,
          command: read.command,
          steps: read.joined ? [] : read.steps,
          conditional: flow.conditional,
        });
    }
    if (read.joined) addFilter(start, read.steps);
  };

  const addGitShow = (args: Array<ShellWord | undefined>, flow: Flow) => {
    const show = gitShow(args);
    if (!show) return;
    let directory = scope.cwd;
    for (const part of show.directory) directory = part && resolveWord(part, directory, aliases);
    if (!directory || directory.glob) return;
    for (const { object, path } of show.objects) {
      const shown = resolveWord(literalWord(path), directory, aliases);
      if (shown)
        push({
          path: shown.text,
          glob: false,
          command: "git show",
          steps: [],
          conditional: flow.conditional,
          git: { directory: directory.text, object },
        });
    }
  };

  const command = (node: ShellNode, flow: Flow) => {
    const name = commandName(node, scope);
    if (name === undefined) return;
    const args = argumentNodes(node).map((child) => readWord(child, scope));
    const prefixes = node.children.filter((child) => child.type === "variable_assignment");
    if (name === "cd" || name === "pushd" || name === "popd") {
      const operands = args.filter((word) => !word || !/^(-[LP]|--)$/.test(word.text));
      const target = operands.length ? operands[0] : scope.vars.get("HOME");
      scope.cwd =
        name === "cd" &&
        !prefixes.length &&
        operands.length <= 1 &&
        target &&
        !target.text.startsWith("-")
          ? resolveWord(target, scope.cwd, aliases)
          : undefined;
      return;
    }
    if (name === "read" || name === "mapfile") {
      for (const word of args) if (word) scope.vars.delete(word.text);
      return;
    }
    if (flow.silent) return;
    if (name === "git") {
      if (!prefixes.some((prefix) => prefix.text.startsWith("GIT_"))) addGitShow(args, flow);
      return;
    }
    const read = readCommand(name, args);
    if (read) addReads(read, flow);
  };

  const filterSteps = (stage: ShellNode): BashReadStep[] | undefined => {
    const { node, silent } = unwrap(stage);
    if (silent || node?.type !== "command") return undefined;
    const name = commandName(node, scope);
    if (name === undefined || SEARCHES.has(name)) return undefined;
    if (name === "tee") return [];
    const args = argumentNodes(node).map((child) => readWord(child, scope));
    if (name === "cat" && !args.length) return [];
    const read = readCommand(name, args);
    return read && !read.files.length ? read.steps : undefined;
  };
  const isSource = (stage: ShellNode): boolean => {
    const { node } = unwrap(stage);
    if (!node) return false;
    if (PRINTING_BLOCKS.has(node.type)) return true;
    if (node.type !== "command") return false;
    const name = commandName(node, scope);
    if (name === undefined) return false;
    const args = argumentNodes(node).map((child) => readWord(child, scope));
    return !!readCommand(name, args)?.files.length;
  };
  const pipeline = (node: ShellNode, flow: Flow) => {
    const stages = named(node);
    const lead = unwrap(stages[0]).node;
    if (stages[0].type === "redirected_statement" && lead?.type === "list") {
      const redirections = stages[0].children.filter(isRedirect);
      const separators = node.children.filter((child) => !child.named);
      list(lead, flow, (right, next) =>
        pipeline(
          {
            ...node,
            children: [redirectedNode(right, redirections), ...separators, ...stages.slice(1)],
          },
          next,
        ),
      );
      return;
    }
    let first = stages.length - 1;
    while (first > 0 && !isSource(stages[first])) first--;
    const steps: BashReadStep[] = [];
    for (const stage of stages.slice(first + 1)) {
      const added = filterSteps(stage);
      if (!added) return;
      steps.push(...added);
    }
    const start = result.length;
    isolated(() => visit(stages[first], first ? { ...flow, stdin: undefined } : flow));
    addFilter(start, steps);
  };

  const redirected = (node: ShellNode, flow: Flow) => {
    const heredocs = node.children.filter((child) => child.type === "heredoc_redirect");
    const own = [...node.children, ...heredocs.flatMap((heredoc) => heredoc.children)].filter(
      (child) => child.type === "file_redirect",
    );
    const body = named(node).find((child) => !isRedirect(child));
    if (body?.type === "list")
      list(body, flow, (right, next) => redirected(redirectedNode(right, own), next));
    else if (body) {
      const { silent, stdin } = redirects(own);
      visit(body, {
        ...flow,
        silent: flow.silent || silent,
        stdin: stdin ? readWord(stdin, scope) : flow.stdin,
      });
    }
    for (const heredoc of heredocs)
      for (const child of named(heredoc))
        if (child.type === "command" || child.type === "list") visit(child, flow);
  };
  const list = (
    node: ShellNode,
    flow: Flow,
    runRight: RunRight = (right, next) => visit(right, next),
  ): void => {
    const [left, right] = named(node);
    const either = node.children.some((child) => !child.named && child.type === "||");
    visit(left, flow);
    if (!right) return;
    if (either) branches([() => runRight(right, { ...flow, conditional: true })]);
    else runRight(right, flow);
  };

  const visitAll = (nodes: ShellNode[], flow: Flow) => {
    for (const child of nodes) visit(child, flow);
  };
  const forLoop = (node: ShellNode, flow: Flow) => {
    const children = named(node);
    const variable = children.find((child) => child.type === "variable_name")?.text;
    const body = children.find((child) => child.type === "do_group");
    if (!variable || !body) return;
    const items = children
      .filter((child) => child !== body && child.type !== "variable_name")
      .map((child) => readWord(child, scope));
    if (!items.length || items.length > MAX_LOOP_ITEMS || items.some((item) => !item)) {
      scope.vars.delete(variable);
      branches([() => visit(body, { ...flow, conditional: true })]);
      return;
    }
    for (const item of items as ShellWord[]) {
      const value = item.glob ? resolveWord(item, scope.cwd, aliases) : item;
      if (value) scope.vars.set(variable, value);
      else scope.vars.delete(variable);
      visit(body, item.glob ? { ...flow, conditional: true } : flow);
    }
  };
  const ifStatement = (node: ShellNode, flow: Flow) => {
    const conditional = { ...flow, conditional: true };
    const then = node.children.findIndex((child) => !child.named && child.type === "then");
    const isClause = (child: ShellNode) =>
      child.type === "elif_clause" || child.type === "else_clause";
    visitAll(named({ ...node, children: node.children.slice(0, then) }), flow);
    const rest = named({ ...node, children: node.children.slice(then) });
    branches([
      () =>
        visitAll(
          rest.filter((child) => !isClause(child)),
          conditional,
        ),
      ...rest.filter(isClause).map((clause) => () => visitAll(named(clause), conditional)),
    ]);
  };
  const caseStatement = (node: ShellNode, flow: Flow) => {
    const items = named(node).filter((child) => child.type === "case_item");
    branches(
      items.map((item) => () => {
        const close = item.children.findIndex((child) => !child.named && child.type === ")");
        visitAll(named({ ...item, children: item.children.slice(close + 1) }), {
          ...flow,
          conditional: true,
        });
      }),
    );
  };

  const visit = (node: ShellNode, flow: Flow): void => {
    if (++visits > MAX_VISITS || result.length >= MAX_OPERANDS_PER_CALL) return;
    switch (node.type) {
      case "program":
      case "do_group":
      case "compound_statement":
      case "negated_command":
      case "variable_assignments":
        return visitAll(named(node), flow);
      case "subshell":
        return isolated(() => visitAll(named(node), flow));
      case "list":
        return list(node, flow);
      case "pipeline":
        return pipeline(node, flow);
      case "redirected_statement":
        return redirected(node, flow);
      case "command":
        return command(node, flow);
      case "variable_assignment":
        return assign(node);
      case "declaration_command":
      case "unset_command":
        return declare(node);
      case "for_statement":
        return forLoop(node, flow);
      case "if_statement":
        return ifStatement(node, flow);
      case "case_statement":
        return caseStatement(node, flow);
      case "while_statement": {
        const children = named(node);
        const body = children.pop();
        visitAll(children, flow);
        if (body) branches([() => visit(body, { ...flow, conditional: true })]);
        return;
      }
      default:
        return;
    }
  };

  visit(root, { silent: false, conditional: false });
  return result;
}
