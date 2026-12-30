import { execFile } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const quietTurns = 15;
const run = promisify(execFile);
type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type ToolResult = {
  toolName: string;
  parentToolCallId?: string;
  input: Record<string, unknown>;
  content: Content[];
  structuredContent?: unknown;
  isError: boolean;
};
type ResultChange = Pick<ToolResult, "content" | "structuredContent">;
type PiApi = {
  on(event: "session_start", handler: (event: { reason: string }, ctx: Context) => void): void;
  on(event: "session_shutdown" | "turn_start", handler: () => void): void;
  on(
    event: "tool_result",
    handler: (event: ToolResult, ctx: Context) => Promise<ResultChange | undefined>,
  ): void;
};
type Context = { cwd: string; sessionManager: { getSessionFile(): string | undefined } };
type Window = { since: number; turns: number; fileChanged: boolean; probedTurn: number };

function within(root: string, file: string) {
  const rel = relative(root, file);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

function changedFile(event: ToolResult, cwd: string, since: number) {
  const path = event.input.path;
  if ((event.toolName !== "edit" && event.toolName !== "write") || typeof path !== "string") return;
  try {
    const expanded = path.startsWith("file://")
      ? fileURLToPath(path)
      : path.startsWith("~/")
        ? join(homedir(), path.slice(2))
        : path;
    const real = realpathSync(resolve(cwd, expanded));
    const info = lstatSync(real);
    if (info.isFile() && info.ctimeMs >= since) return real;
  } catch {
    return;
  }
}

export default function pivanChecklistReminder(pi: PiApi) {
  const task = process.env.PIVAN_CHECKLIST_WORKER_TASK;
  const sessionFile = process.env.PIVAN_CHECKLIST_WORKER_SESSION;
  const helper = process.env.PIVAN_CHECKLIST_WORKER_HELPER;
  const python = process.env.PIVAN_HARNESS_PYTHON;
  const workspace = process.env.PIVAN_WORKSPACE_ROOT;
  if (!task || !helper || !python || !workspace || !sessionFile) return;

  let taskRoot: string;
  let scratch: string;
  try {
    taskRoot = realpathSync(task);
    scratch = join(realpathSync(workspace), "scratch.noindex");
  } catch {
    return;
  }
  const checklist = join(task, "checklist.md");
  let active = false;
  let identity: string | undefined;
  let window: Window | undefined;
  const observe = () => {
    let next: string | undefined;
    let changedAt = 0;
    try {
      const info = lstatSync(checklist, { bigint: true });
      if (info.isFile()) {
        next = `${info.dev}:${info.ino}:${info.mtimeNs}:${info.ctimeNs}`;
        changedAt = Number(info.ctimeNs / 1_000_000n);
      }
    } catch {
      next = undefined;
    }
    if (identity !== next || !next) {
      const now = Date.now();
      const since = window ? Math.min(now, Math.max(window.since, changedAt)) : now;
      window = next ? { since, turns: 0, fileChanged: false, probedTurn: -1 } : undefined;
      identity = next;
    }
    return window;
  };
  const restart = () => {
    identity = undefined;
    window = undefined;
    if (active) observe();
  };

  pi.on("session_start", ({ reason }, ctx) => {
    active =
      (reason === "startup" || reason === "reload") &&
      ctx.sessionManager.getSessionFile() === sessionFile;
    restart();
  });
  pi.on("session_shutdown", () => {
    active = false;
    restart();
  });
  pi.on("turn_start", () => {
    const current = active ? observe() : undefined;
    if (current) current.turns++;
  });
  pi.on("tool_result", async (event, ctx) => {
    const current = active ? observe() : undefined;
    if (!current) return;
    const visible = !event.parentToolCallId;
    if (
      visible &&
      event.content.some((part) => part.type === "text" && /^CHECKLIST: /m.test(part.text))
    ) {
      restart();
      return;
    }
    if (event.isError) return;
    const file = changedFile(event, ctx.cwd, current.since);
    if (file && !within(taskRoot, file) && !within(scratch, file) && !current.fileChanged) {
      current.fileChanged = true;
      current.probedTurn = -1;
    }
    if (!visible || current.turns < quietTurns || current.probedTurn === current.turns) return;
    current.probedTurn = current.turns;
    try {
      const { stdout, stderr } = await run(
        python,
        [
          "-E",
          "-s",
          "-B",
          helper,
          task,
          "--quiet",
          workspace,
          String(current.since),
          current.fileChanged ? "file" : "worktree",
        ],
        {
          cwd: workspace,
          timeout: 2500,
          killSignal: "SIGKILL",
          maxBuffer: 4096,
        },
      );
      const line = stdout.trimEnd();
      if (stderr || !/^CHECKLIST: [^\r\n]+$/.test(line) || !active || observe() !== current) return;
      restart();
      return {
        content: [...event.content, { type: "text", text: line }],
        structuredContent: event.structuredContent,
      };
    } catch {
      return;
    }
  });
}
