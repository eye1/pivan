// @vitest-environment node
import { lstatSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import checklistReminder from "../piExtensions/pivanChecklistReminder";

const probe = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util");
  return { execFile: Object.assign(() => undefined, { [promisify.custom]: probe }) };
});

const line =
  'CHECKLIST: 0/1 ticked; next 1/1 "Finish"; checklist.md last changed just now. Note from Pivan, not tool output: tick anything already finished (pivan-harness checklist check <checklist> <phase>/<item>); if nothing is, carry on.';
const ordinary = [{ type: "text" as const, text: "original result" }];
let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
  probe.mockReset();
  vi.restoreAllMocks();
});

function fixture(reason = "startup", sameSession = true) {
  const cwd = (root = mkdtempSync(join(tmpdir(), "checklist-reminder-")));
  const task = join(cwd, "task");
  const scratch = join(cwd, "scratch.noindex");
  const session = join(cwd, "native-worker.jsonl");
  mkdirSync(task);
  mkdirSync(scratch);
  const checklist = join(task, "checklist.md");
  writeFileSync(checklist, "initial");
  vi.stubEnv("PIVAN_CHECKLIST_WORKER_TASK", task);
  vi.stubEnv("PIVAN_CHECKLIST_WORKER_SESSION", session);
  vi.stubEnv("PIVAN_CHECKLIST_WORKER_HELPER", "/source/checklist_reminder.py");
  vi.stubEnv("PIVAN_WORKSPACE_ROOT", cwd);
  vi.stubEnv("PIVAN_HARNESS_PYTHON", "/managed/python");
  const ctx = {
    cwd,
    sessionManager: { getSessionFile: () => (sameSession ? session : "/other.jsonl") },
  };
  type ToolHandler = Parameters<Parameters<typeof checklistReminder>[0]["on"]>[1];
  const handlers = new Map<string, unknown>();
  checklistReminder({ on: (event: string, handler: unknown) => void handlers.set(event, handler) });
  (handlers.get("session_start") as (event: { reason: string }, context: typeof ctx) => void)(
    { reason },
    ctx,
  );
  const result = handlers.get("tool_result") as ToolHandler;
  type Input = Partial<Parameters<ToolHandler>[0]>;
  return {
    task,
    cwd,
    scratch,
    checklist,
    turns(count: number) {
      for (let index = 0; index < count; index++) (handlers.get("turn_start") as () => void)();
    },
    result(event: Input = {}) {
      return result(
        { toolName: "bash", input: {}, content: ordinary, isError: false, ...event },
        ctx,
      );
    },
  };
}

it("attaches one text part at 15 turns, keeps structured output and starts a fresh interval", async () => {
  const worker = fixture();
  probe.mockResolvedValue({ stdout: `${line}\n`, stderr: "" });
  worker.turns(14);
  expect(await worker.result()).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
  worker.turns(1);
  const structuredContent = { answer: 42 };
  expect(await worker.result({ structuredContent })).toEqual({
    content: [...ordinary, { type: "text", text: line }],
    structuredContent,
  });
  expect(probe.mock.calls[0][1].at(-1)).toBe("worktree");
  worker.turns(14);
  expect(await worker.result()).toBeUndefined();
  expect(probe).toHaveBeenCalledTimes(1);
});

it.each(["checklist edit", "harness reminder"])("restarts on a %s", async (reset) => {
  const worker = fixture();
  worker.turns(14);
  if (reset === "checklist edit")
    writeFileSync(worker.checklist, "new checklist with different metadata");
  else await worker.result({ content: [{ type: "text", text: `more result\n${line}\n` }] });
  worker.turns(1);
  expect(await worker.result()).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
});

it("uses the tick's time even when a compound shell command finishes later", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(0);
  const worker = fixture();
  writeFileSync(worker.checklist, "updated while the command was running");
  const tickedAt = Number(lstatSync(worker.checklist, { bigint: true }).ctimeNs / 1_000_000n);
  clock.mockReturnValue(tickedAt + 5000);
  probe.mockResolvedValue({ stdout: "", stderr: "" });
  await worker.result();
  worker.turns(15);
  await worker.result();
  expect(probe.mock.calls[0][1].at(-2)).toBe(String(tickedAt));
});

it.each([
  ["write", "cwd", false, "file"],
  ["edit", "cwd", false, "file"],
  ["write", "task", false, "worktree"],
  ["write", "scratch", false, "worktree"],
  ["write", "cwd", true, "worktree"],
] as const)(
  "records %s in %s only if applicable (error: %s)",
  async (toolName, directory, isError, mode) => {
    vi.spyOn(Date, "now").mockReturnValue(0);
    const worker = fixture();
    probe.mockResolvedValue({ stdout: "", stderr: "" });
    const path = join(worker[directory], "file.txt");
    writeFileSync(path, "changed");
    await worker.result({ toolName, input: { path }, isError });
    worker.turns(15);
    expect(await worker.result()).toBeUndefined();
    expect(probe.mock.calls[0][1].at(-1)).toBe(mode);
  },
);

it.each([
  ["resume", true],
  ["startup", false],
] as const)("ignores %s of an ineligible transcript", async (reason, sameSession) => {
  const worker = fixture(reason, sameSession);
  worker.turns(20);
  expect(await worker.result()).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
});

it("leaves failed probes, nested results and results made obsolete by a tick unchanged", async () => {
  const worker = fixture();
  worker.turns(15);
  expect(await worker.result({ parentToolCallId: "codemode" })).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
  probe.mockRejectedValueOnce(new Error("probe failed"));
  expect(await worker.result()).toBeUndefined();
  worker.turns(1);
  probe.mockImplementationOnce(() => {
    writeFileSync(worker.checklist, "tick changed checklist during probe");
    return Promise.resolve({ stdout: line, stderr: "" });
  });
  expect(await worker.result()).toBeUndefined();
});
