import type { TaskSummary, WorkspaceSummary } from "../../../types";
import { isCanonicalTaskId } from "../../../lib/taskIdentity";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";

const MAX_COMMAND_CHARS = 20_000;
const MAX_RESULT_CHARS = 200_000;
const MAX_ACTIVITY_ENTRIES = 2_000;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EPIC_PATH_PATTERN = /^epics\/(E\d{4}-[a-z0-9][a-z0-9-]*)$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/i;
const SAFE_STUB_COMMAND_PRELUDES = new Set(["set -e", "set -eu", "set -euo pipefail"]);
const GIT_STATUS_LINE_PATTERN = /^[ MADRCUT?!]{2} .+$/;
const STUB_WARNING_HEADERS = new Set([
  "warning: reconciling deterministic generated summary paths while publishing task stub:",
  "warning: leaving unrelated tracked paths unstaged while publishing task stub:",
  "warning: leaving unrelated untracked paths uncommitted while publishing task stub:",
]);

interface CanonicalStubInvocation {
  epicPath: string;
  slug: string;
}

interface CanonicalStubCommand {
  tokens: string[];
  epicVariable: { name: "EPIC" | "epic"; epicPath: string } | null;
}

interface WorkspaceVariable {
  name: "WORKSPACE" | "workspace";
  root: string;
}

interface StubResult {
  task_id: string;
  task_dir: string;
  version?: string | null;
  version_dir?: string | null;
  commit: string;
  push_status: string;
}

export interface GuidedTaskCreationEvidence {
  task: TaskSummary;
  taskPath: string;
  taskId: string;
  commit: string;
}

interface GuidedTaskCreationEvidenceInput {
  workspace: WorkspaceSummary | null;
  toolName: string | null | undefined;
  toolInput: unknown;
  resultContent: string;
  isError: boolean;
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "");
}

function tokenizeBoundedShellCommand(command: string): string[] | null {
  if (!command.trim() || command.length > MAX_COMMAND_CHARS) return null;
  if (
    command.includes("\n") ||
    command.includes("\r") ||
    command.includes("`") ||
    command.includes("$(")
  ) {
    return null;
  }

  const tokens: string[] = [];
  let token = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (const char of command) {
    if (escaped) {
      token += char;
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      else token += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (";&|<>".includes(char)) return null;
    if (/\s/.test(char)) {
      if (token) {
        tokens.push(token);
        token = "";
      }
      continue;
    }
    token += char;
  }

  if (escaped || quote) return null;
  if (token) tokens.push(token);
  return tokens;
}

function splitTopLevelAndAnd(command: string): [string, string] | null {
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (";|<>".includes(char)) return null;
    if (char === "&") {
      if (command[index + 1] !== "&") return null;
      const left = command.slice(0, index).trim();
      const right = command.slice(index + 2).trim();
      if (!left || !right || right.includes("&&")) return null;
      return [left, right];
    }
  }

  return null;
}

function stripSafeOutputLimiter(line: string): string | null {
  const match = /\s+2>&1\s*\|\s*tail\s+-\d+\s*$/.exec(line);
  if (!match) return line;

  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (let index = 0; index < match.index; index += 1) {
    const char = line[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') quote = char;
  }

  return quote ? null : line.slice(0, match.index).trimEnd();
}

function tokenizeCanonicalStubLine(line: string, workspaceRoot: string): string[] | null {
  const boundedLine = stripSafeOutputLimiter(line);
  if (!boundedLine) return null;
  const directTokens = tokenizeBoundedShellCommand(boundedLine);
  if (directTokens) return directTokens;

  const splitCommand = splitTopLevelAndAnd(boundedLine);
  if (!splitCommand) return null;
  const [left, right] = splitCommand;
  const leftTokens = tokenizeBoundedShellCommand(left);
  if (
    !leftTokens ||
    leftTokens.length !== 2 ||
    leftTokens[0] !== "cd" ||
    normalizePath(leftTokens[1]) !== normalizePath(workspaceRoot)
  ) {
    return null;
  }
  return tokenizeBoundedShellCommand(right);
}

function variableReference(name: string): Set<string> {
  return new Set([`$${name}`, `\${${name}}`]);
}

function resolveWorkspaceVariableValue(
  value: string,
  workspaceVariable: WorkspaceVariable | null,
): { value: string; usedVariable: boolean } {
  if (!workspaceVariable) return { value, usedVariable: false };
  const references = variableReference(workspaceVariable.name);
  if (references.has(value)) return { value: workspaceVariable.root, usedVariable: true };
  for (const reference of references) {
    const prefix = `${reference}/`;
    if (value.startsWith(prefix)) {
      return {
        value: `${workspaceVariable.root}/${value.slice(prefix.length)}`,
        usedVariable: true,
      };
    }
  }
  return { value, usedVariable: false };
}

function parseWorkspaceVariableLine(line: string, workspaceRoot: string): WorkspaceVariable | null {
  const tokens = tokenizeBoundedShellCommand(line);
  if (!tokens || tokens.length !== 1) return null;
  const match = /^(WORKSPACE|workspace)=(.+)$/.exec(tokens[0]);
  if (!match) return null;
  if (normalizePath(match[2]) !== normalizePath(workspaceRoot)) return null;
  return { name: match[1] as "WORKSPACE" | "workspace", root: normalizePath(workspaceRoot) };
}

function parseWorkspaceCdLine(
  line: string,
  workspaceRoot: string,
  workspaceVariable: WorkspaceVariable | null,
): { usedWorkspaceVariable: boolean } | null {
  const tokens = tokenizeBoundedShellCommand(line);
  if (!tokens || tokens.length !== 2 || tokens[0] !== "cd") return null;
  const resolved = resolveWorkspaceVariableValue(tokens[1], workspaceVariable);
  return normalizePath(resolved.value) === normalizePath(workspaceRoot)
    ? { usedWorkspaceVariable: resolved.usedVariable }
    : null;
}

function parseEpicVariableLine(
  line: string,
  workspaceRoot: string,
  workspaceVariable: WorkspaceVariable | null,
): { name: "EPIC" | "epic"; epicPath: string; usedWorkspaceVariable: boolean } | null {
  const tokens = tokenizeBoundedShellCommand(line);
  if (!tokens || tokens.length !== 1) return null;
  const match = /^(EPIC|epic)=(.+)$/.exec(tokens[0]);
  if (!match) return null;
  const resolved = resolveWorkspaceVariableValue(match[2], workspaceVariable);
  const epicPath = canonicalEpicPath(resolved.value, workspaceRoot);
  if (!epicPath) return null;
  return {
    name: match[1] as "EPIC" | "epic",
    epicPath,
    usedWorkspaceVariable: resolved.usedVariable,
  };
}

function tokenizeCanonicalStubCommand(
  command: string,
  workspaceRoot: string,
): CanonicalStubCommand | null {
  if (!command.trim() || command.length > MAX_COMMAND_CHARS) return null;
  if (command.includes("`") || command.includes("$(")) return null;

  const normalized = command.replace(/\r\n/g, "\n");
  if (normalized.includes("\r")) return null;
  const lines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  let index = 0;
  if (SAFE_STUB_COMMAND_PRELUDES.has(lines[index])) index += 1;

  const workspaceVariable =
    index < lines.length ? parseWorkspaceVariableLine(lines[index], workspaceRoot) : null;
  if (workspaceVariable) index += 1;
  let workspaceVariableUsed = false;
  let sawWorkspaceCd = false;
  let epicVariable: { name: "EPIC" | "epic"; epicPath: string } | null = null;

  while (index < lines.length - 1) {
    if (!sawWorkspaceCd) {
      const workspaceCd = parseWorkspaceCdLine(lines[index], workspaceRoot, workspaceVariable);
      if (workspaceCd) {
        workspaceVariableUsed ||= workspaceCd.usedWorkspaceVariable;
        sawWorkspaceCd = true;
        index += 1;
        continue;
      }
    }
    if (!epicVariable) {
      const parsedEpicVariable = parseEpicVariableLine(
        lines[index],
        workspaceRoot,
        workspaceVariable,
      );
      if (parsedEpicVariable) {
        workspaceVariableUsed ||= parsedEpicVariable.usedWorkspaceVariable;
        epicVariable = {
          name: parsedEpicVariable.name,
          epicPath: parsedEpicVariable.epicPath,
        };
        index += 1;
        continue;
      }
    }
    return null;
  }

  if (workspaceVariable && !workspaceVariableUsed) return null;
  if (index !== lines.length - 1) return null;
  const tokens = tokenizeCanonicalStubLine(lines[index], workspaceRoot);
  return tokens ? { tokens, epicVariable } : null;
}

function canonicalEpicPath(epicArg: string, workspaceRoot: string): string | null {
  const normalizedArg = normalizePath(epicArg);
  if (EPIC_PATH_PATTERN.test(normalizedArg)) return normalizedArg;

  if (!workspaceRoot) return null;
  const workspacePrefix = `${workspaceRoot}/`;
  if (!normalizedArg.startsWith(workspacePrefix)) return null;
  const relativeArg = normalizedArg.slice(workspacePrefix.length);
  return EPIC_PATH_PATTERN.test(relativeArg) ? relativeArg : null;
}

function isBashToolName(toolName: string | null | undefined): boolean {
  const normalized = toolName?.trim();
  return normalized === "bash" || normalized?.endsWith(".bash") === true;
}

function toolInputRecord(input: unknown): Record<string, unknown> | null {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  if (typeof input !== "string" || !input.trim() || input.length > MAX_COMMAND_CHARS) {
    return null;
  }
  try {
    const parsed = JSON.parse(input) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function canonicalStubInvocation(
  toolName: string | null | undefined,
  input: unknown,
  workspaceRoot: string,
): CanonicalStubInvocation | null {
  if (!isBashToolName(toolName)) return null;
  const inputRecord = toolInputRecord(input);
  if (!inputRecord) return null;
  const command = inputRecord.command;
  if (typeof command !== "string") return null;
  const parsedCommand = tokenizeCanonicalStubCommand(command, workspaceRoot);
  if (!parsedCommand) return null;
  const { tokens, epicVariable } = parsedCommand;
  if (tokens.length < 7) return null;
  if (tokens[0] !== "pivan-harness") return null;

  let commandIndex = 1;
  if (tokens[commandIndex] === "--workspace") {
    const helperWorkspace = tokens[commandIndex + 1];
    if (!helperWorkspace || normalizePath(helperWorkspace) !== normalizePath(workspaceRoot))
      return null;
    commandIndex += 2;
  }
  if (tokens[commandIndex] !== "create-task-stub") return null;

  const epicArg = tokens[commandIndex + 1];
  const variableReferences = epicVariable
    ? new Set([`$${epicVariable.name}`, `\${${epicVariable.name}}`])
    : null;
  const epicPath = variableReferences?.has(epicArg)
    ? epicVariable?.epicPath
    : canonicalEpicPath(epicArg, workspaceRoot);
  if (epicVariable && !variableReferences?.has(epicArg)) return null;
  const slug = tokens[commandIndex + 2];
  if (!epicPath || !SLUG_PATTERN.test(slug)) return null;

  let titleCount = 0;
  let jsonCount = 0;
  for (let index = commandIndex + 3; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "--title") {
      const title = tokens[index + 1];
      if (!title || title.startsWith("--")) return null;
      titleCount += 1;
      index += 1;
      continue;
    }
    if (token === "--json") {
      jsonCount += 1;
      continue;
    }
    if (token === "--max-retries") {
      const retries = tokens[index + 1];
      if (!retries || !/^\d+$/.test(retries) || Number(retries) < 1) return null;
      index += 1;
      continue;
    }
    return null;
  }

  if (titleCount !== 1 || jsonCount !== 1) return null;
  return { epicPath, slug } satisfies CanonicalStubInvocation;
}

function hasCanonicalWarningPrefix(lines: string[]): boolean {
  let sawHeader = false;
  let pathsAfterHeader = 0;

  for (const line of lines) {
    if (STUB_WARNING_HEADERS.has(line)) {
      if (sawHeader && pathsAfterHeader === 0) return false;
      sawHeader = true;
      pathsAfterHeader = 0;
      continue;
    }
    if (!sawHeader || !GIT_STATUS_LINE_PATTERN.test(line)) return false;
    pathsAfterHeader += 1;
  }

  return sawHeader && pathsAfterHeader > 0;
}

const STUB_RESULT_KEYS = ["task_id", "task_dir", "commit", "push_status"] as const;

function stubResultFromValue(value: unknown): StubResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = value as Record<string, unknown>;
  if (STUB_RESULT_KEYS.some((key) => typeof result[key] !== "string")) return null;
  return result as unknown as StubResult;
}

function parseTerminalStubResult(content: string): StubResult | null {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();
    const terminalResult = lines.pop();
    if (!terminalResult || !hasCanonicalWarningPrefix(lines)) return null;
    try {
      value = JSON.parse(terminalResult);
    } catch {
      return null;
    }
  }
  return stubResultFromValue(value);
}

function wrappedTerminalContent(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  const candidates: string[] = [];

  const collectStdoutStderr = (candidate: Record<string, unknown>) => {
    const stdout = candidate.stdout;
    const stderr = candidate.stderr;
    if (typeof stdout !== "string") return;
    if (typeof stderr === "string" && stderr.trim()) {
      candidates.push(`${stderr.replace(/\s+$/u, "")}\n${stdout.replace(/^\s+/u, "")}`);
      return;
    }
    candidates.push(stdout);
  };

  collectStdoutStderr(record);
  if (typeof record.result === "string") candidates.push(record.result);
  if (record.result && typeof record.result === "object" && !Array.isArray(record.result)) {
    collectStdoutStderr(record.result as Record<string, unknown>);
  }

  return candidates;
}

function parseStubResult(content: string): StubResult | null {
  if (!content.trim() || content.length > MAX_RESULT_CHARS) return null;
  const direct = parseTerminalStubResult(content);
  if (direct) return direct;

  let wrapper: unknown;
  try {
    wrapper = JSON.parse(content);
  } catch {
    return null;
  }

  for (const candidate of wrappedTerminalContent(wrapper)) {
    if (candidate.length > MAX_RESULT_CHARS) continue;
    const parsed = parseTerminalStubResult(candidate);
    if (parsed) return parsed;
  }
  return null;
}

function allTasks(workspace: WorkspaceSummary): TaskSummary[] {
  return workspace.epics.flatMap((epic) => epic.tasks);
}

export function validateGuidedTaskCreationEvidence({
  workspace,
  toolName,
  toolInput,
  resultContent,
  isError,
}: GuidedTaskCreationEvidenceInput): GuidedTaskCreationEvidence | null {
  if (!workspace || isError) return null;
  const root = normalizePath(workspace.root);
  if (!root) return null;
  const invocation = canonicalStubInvocation(toolName, toolInput, root);
  const result = parseStubResult(resultContent);
  if (!invocation || !result) return null;
  if (
    result.push_status !== "pushed" ||
    !isCanonicalTaskId(result.task_id) ||
    !COMMIT_PATTERN.test(result.commit)
  ) {
    return null;
  }

  const expectedEpicPath = `${root}/${invocation.epicPath}`;
  const expectedTaskPath = `${expectedEpicPath}/${result.task_id}-${invocation.slug}`;
  const taskPath = normalizePath(result.task_dir);
  const taskStateDir = result.version_dir ? normalizePath(result.version_dir) : taskPath;
  if (taskPath !== expectedTaskPath || ![taskPath, `${taskPath}/v1`].includes(taskStateDir)) {
    return null;
  }

  const matches = allTasks(workspace).filter(
    (task) =>
      normalizePath(task.path) === taskPath &&
      task.id === result.task_id &&
      task.slug === invocation.slug,
  );
  if (matches.length !== 1) return null;

  return {
    task: matches[0],
    taskPath,
    taskId: result.task_id,
    commit: result.commit,
  };
}

export function findGuidedTaskCreationEvidenceInActivity({
  workspace,
  entries,
}: {
  workspace: WorkspaceSummary | null;
  entries: PiRpcActivityEntry[];
}): GuidedTaskCreationEvidence | null {
  if (!workspace || entries.length > MAX_ACTIVITY_ENTRIES) return null;
  const invocationById = new Map<string, Extract<PiRpcActivityEntry, { type: "tool-use" }>>();
  const evidenceByTaskPath = new Map<string, GuidedTaskCreationEvidence>();

  for (const entry of entries) {
    if (entry.type === "tool-use") {
      if (invocationById.has(entry.id)) return null;
      invocationById.set(entry.id, entry);
      continue;
    }
    if (entry.type !== "tool-result") continue;
    const invocation = invocationById.get(entry.toolUseId);
    if (!invocation) continue;
    invocationById.delete(entry.toolUseId);
    const evidence = validateGuidedTaskCreationEvidence({
      workspace,
      toolName: invocation.name,
      toolInput: invocation.input,
      resultContent: entry.content,
      isError: entry.isError,
    });
    if (evidence) evidenceByTaskPath.set(evidence.taskPath, evidence);
  }

  return evidenceByTaskPath.size === 1 ? [...evidenceByTaskPath.values()][0] : null;
}
